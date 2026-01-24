const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const ip = require('ip');
const os = require('os');
const { exec } = require('child_process');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const UPLOAD_FOLDER = path.join(process.cwd(), 'uploads');
const PUBLIC_UPLOAD_FOLDER = path.join(UPLOAD_FOLDER, 'public');
const ALLOWED_EXTENSIONS = new Set(["txt", "pdf", "png", "jpg", "jpeg", "gif", "mp4", "zip", "rar", "exe", "iso"]);

// Ensure upload folders exist
if (!fs.existsSync(UPLOAD_FOLDER)) fs.mkdirSync(UPLOAD_FOLDER);
if (!fs.existsSync(PUBLIC_UPLOAD_FOLDER)) fs.mkdirSync(PUBLIC_UPLOAD_FOLDER);

// --- Multer Configuration (Private P2P) ---
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const roomId = req.query.room;
        console.log(`[Debug] Upload Request for Room: ${roomId}`);
        
        if (!roomId) {
            console.error("[Debug] Missing room ID");
            return cb(new Error("Missing room ID in upload request"));
        }
        
        const roomDir = path.join(UPLOAD_FOLDER, roomId);
        console.log(`[Debug] Target Dir: ${roomDir}`);
        
        try {
            if (!fs.existsSync(roomDir)) {
                console.log(`[Debug] Creating directory: ${roomDir}`);
                fs.mkdirSync(roomDir, { recursive: true });
            }
            cb(null, roomDir);
        } catch (e) {
            console.error("[Debug] Mkdir Error:", e);
            cb(e);
        }
    },
    filename: (req, file, cb) => {
        cb(null, file.originalname);
    }
});
const upload = multer({ 
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 * 1024 } // 10GB
});

// --- Multer Configuration (Public Share) ---
const publicStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, PUBLIC_UPLOAD_FOLDER),
    filename: (req, file, cb) => cb(null, file.originalname)
});
const publicUpload = multer({ storage: publicStorage });

// --- View Engine Setup ---
app.set('view engine', 'html');
app.engine('html', require('ejs').renderFile);
app.set('views', path.join(__dirname, 'templates'));
app.use('/static', express.static(path.join(__dirname, 'static')));

// --- State ---
let connectedClients = {}; // { sid: { ip: "...", status: "available"|"paired", paired_with: "..." } }
let clipboardHistory = []; // Clipboard history buffer

function getClientList() {
    return Object.keys(connectedClients).map(sid => ({
        sid: sid,
        ip: connectedClients[sid].ip,
        username: connectedClients[sid].username || 'Anonymous',
        status: connectedClients[sid].status,
        activity: connectedClients[sid].activity || 'Idle'
    }));
}

function getFullClientList() {
    return Object.keys(connectedClients).map(sid => ({
        sid: sid,
        ip: connectedClients[sid].ip,
        username: connectedClients[sid].username || 'Anonymous',
        status: connectedClients[sid].status,
        activity: connectedClients[sid].activity || 'Idle',
        room: connectedClients[sid].room || '-'
    }));
}

// --- Routes ---

app.get('/public', (req, res) => {
    const files = fs.readdirSync(PUBLIC_UPLOAD_FOLDER);
    res.render('public', { files: files });
});

app.get('/public/download/:filename', (req, res) => {
    const filePath = path.join(PUBLIC_UPLOAD_FOLDER, req.params.filename);
    if (fs.existsSync(filePath)) {
        res.download(filePath);
    } else {
        res.status(404).send('File not found');
    }
});

// Ownership Map: { "file.txt": "NeonPanda#42" }
let publicFileOwners = {};

// WebRTC Rooms
const webrtcRooms = {};

app.post('/public/upload', publicUpload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file" });
    
    // Save owner
    const uploader = req.body.uploader || 'Anonymous';
    publicFileOwners[req.file.filename] = uploader;
    
    io.emit('public_file_added', { filename: req.file.filename, uploader: uploader });
    res.json({ success: true });
});

app.delete('/public/delete/:filename', (req, res) => {
    const filename = req.params.filename;
    const requester = req.query.requester;
    const clientIp = req.socket.remoteAddress;
    const isHost = clientIp === '::1' || clientIp === '127.0.0.1' || clientIp === '::ffff:127.0.0.1';
    
    const owner = publicFileOwners[filename];
    
    // Allow if: Host OR Owner matches OR No owner recorded (legacy file)
    if (isHost || !owner || owner === requester) {
        const filePath = path.join(PUBLIC_UPLOAD_FOLDER, filename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            delete publicFileOwners[filename];
            // Broadcast WHO deleted it
            const deleterName = isHost ? 'Host' : requester;
            io.emit('public_file_deleted', { filename: filename, deleter: deleterName });
            res.json({ success: true });
        } else {
            res.status(404).json({ error: "Not found" });
        }
    } else {
        res.status(403).json({ error: "Permission denied. Only " + owner + " can delete this." });
    }
});

// --- Main Routes ---

app.get('/', (req, res) => {
    // Portal / Landing Page (Internet/Network Entry)
    res.render('portal');
});

app.get('/hub', (req, res) => {
    // Native App Dashboard
    const serverIp = ip.address();
    res.render('hub', { server_ip: serverIp });
});

app.get('/web', (req, res) => {
    // WebRTC Module
    const serverIp = ip.address();
    res.render('webrtc', { server_ip: serverIp });
});

app.get('/download', (req, res) => {
    const exePath = path.join(__dirname, 'file transfer.exe');
    if (fs.existsSync(exePath)) {
        res.download(exePath);
    } else {
        res.status(404).send('Download not available yet. Host must build the app.');
    }
});

app.get('/p2p', (req, res) => {
    // Discovery / Scan Page (was root)
    const clientIp = req.socket.remoteAddress.replace(/^.*:/, ''); 
    const serverIp = ip.address(); 
    res.render('p2p_scan', { client_ip: clientIp, server_ip: serverIp });
});

app.get('/clipboard', (req, res) => {
    res.render('clipboard');
});

app.get('/admin', (req, res) => {
    // Security: Only allow localhost
    const clientIp = req.socket.remoteAddress;
    if (clientIp === '::1' || clientIp === '127.0.0.1' || clientIp === '::ffff:127.0.0.1') {
        res.render('admin');
    } else {
        res.status(403).send('Access Denied: Admin panel is for Host PC only.');
    }
});

function getFullClientList() {
    return Object.keys(connectedClients).map(sid => ({
        sid: sid,
        ip: connectedClients[sid].ip,
        username: connectedClients[sid].username || 'Anonymous',
        status: connectedClients[sid].status,
        activity: connectedClients[sid].activity || 'Idle',
        room: connectedClients[sid].room || '-'
    }));
}

app.get('/index', (req, res) => {
    // Transfer Page
    const roomId = req.query.room;
    if (!roomId) return res.redirect('/p2p'); // Force back if no room

    const roomDir = path.join(UPLOAD_FOLDER, roomId);
    
    // Ensure room dir exists so readdir doesn't crash
    if (!fs.existsSync(roomDir)) {
        // If room doesn't exist, it's empty
        return res.render('index', { files: [], roomId: roomId });
    }

    fs.readdir(roomDir, (err, files) => {
        if (err) files = [];
        console.log(`Rendering index for room: ${roomId}`);
        res.render('index', { files: files, roomId: roomId });
    });
});

app.get('/downloads/:room/:filename', (req, res) => {
    const roomId = req.params.room;
    const filename = req.params.filename;
    const filePath = path.join(UPLOAD_FOLDER, roomId, filename);
    
    if (fs.existsSync(filePath)) {
        const stream = fs.createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 });
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        stream.pipe(res);
    } else {
        res.status(404).send('File not found');
    }
});

app.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, error: "No file" });
    }
    
    console.log(`File uploaded to room ${req.query.room}: ${req.file.filename}`);
    // Broadcast only to ROOM
    io.to(req.query.room).emit('file_uploaded', { filename: req.file.filename });
    
    res.json({ success: true, message: "Uploaded", filename: req.file.filename });
});

app.delete('/delete/:room/:filename', (req, res) => {
    const roomId = req.params.room;
    const filename = req.params.filename;
    const filePath = path.join(UPLOAD_FOLDER, roomId, filename);
    
    if (fs.existsSync(filePath)) {
        fs.unlink(filePath, (err) => {
            if (err) return res.status(500).json({ success: false });
            io.to(roomId).emit('file_deleted', { filename: filename });
            res.json({ success: true });
        });
    } else {
        res.status(404).json({ success: false, error: "Not found" });
    }
});

// --- Socket.IO Logic ---

io.on('connection', (socket) => {
    const clientIp = socket.handshake.address.replace(/^.*:/, '');
    console.log(`Client connected: ${socket.id} (${clientIp})`);

    connectedClients[socket.id] = { ip: clientIp, status: "available", paired_with: null };

    // Update everyone's list
    io.emit('update_device_list', getClientList());

    // --- WebRTC Signaling ---
    socket.on('webrtc-create-room', () => {
        const roomCode = Math.floor(100000 + Math.random() * 900000).toString();
        webrtcRooms[roomCode] = [socket.id];
        socket.join(roomCode);
        socket.emit('room-created', roomCode);
    });

    socket.on('webrtc-join-room', (roomCode) => {
        if (webrtcRooms[roomCode] && webrtcRooms[roomCode].length < 2) {
            webrtcRooms[roomCode].push(socket.id);
            socket.join(roomCode);
            socket.emit('room-joined', roomCode);
            io.to(roomCode).emit('start-webrtc', webrtcRooms[roomCode]);
        } else {
            socket.emit('room-not-found');
        }
    });

    socket.on('webrtc-signal', (payload) => {
        io.to(payload.to).emit('webrtc-signal', payload.data);
    });

    socket.on('disconnect', () => {
        console.log(`Client disconnected: ${socket.id}`);
        
        // 1. Handle P2P App Disconnect
        const client = connectedClients[socket.id];
        if (client && client.paired_with) {
            const partnerSid = client.paired_with;
            if (connectedClients[partnerSid]) {
                io.to(partnerSid).emit('peer_disconnected_temp');
                connectedClients[partnerSid].status = 'available';
                connectedClients[partnerSid].paired_with = null;
            }
        }
        delete connectedClients[socket.id];
        io.emit('update_device_list', getClientList());

        // 2. Handle WebRTC Disconnect
        for (const roomCode in webrtcRooms) {
            const index = webrtcRooms[roomCode].indexOf(socket.id);
            if (index !== -1) {
                webrtcRooms[roomCode].splice(index, 1);
                io.to(roomCode).emit('peer-disconnected', socket.id);
                if (webrtcRooms[roomCode].length === 0) {
                    delete webrtcRooms[roomCode];
                }
                break;
            }
        }

        // Auto-Wipe Clipboard if everyone leaves
        if (Object.keys(connectedClients).length === 0) {
            console.log("All clients disconnected. Wiping clipboard history.");
            clipboardHistory = [];
        }
    });

    socket.on('request_device_list', () => {
        socket.emit('update_device_list', getClientList());
    });

    // Signaling for pairing
    socket.on('request_connection', (data) => {
        const targetSid = data.target_sid;
        if (connectedClients[targetSid]) {
            io.to(targetSid).emit('connection_requested', {
                requester_ip: connectedClients[socket.id].ip,
                requester_sid: socket.id
            });
        }
    });

    socket.on('accept_connection', (data) => {
        const requesterSid = data.requester_sid;
        if (connectedClients[requesterSid]) {
            // Generate a unique room ID
            const roomId = Math.random().toString(36).substring(2, 15);
            
            // Mark both as busy/paired in the discovery list (optional, but good practice)
            connectedClients[socket.id].status = "paired";
            connectedClients[requesterSid].status = "paired";
            
            // Tell BOTH to go to the room
            io.to(requesterSid).emit('redirect_to_room', { room: roomId });
            socket.emit('redirect_to_room', { room: roomId });
            
            io.emit('update_device_list', getClientList());
        }
    });

    socket.on('join_transfer_room', (data) => {
        const roomId = data.room;
        socket.join(roomId);
        console.log(`Socket ${socket.id} joined room ${roomId}`);
        
        // Save room info to client state
        if (!connectedClients[socket.id]) {
             // If they refreshed, they might be missing from discovery list. Re-add them temporarily?
             // Or just store local state.
             connectedClients[socket.id] = { ip: socket.handshake.address.replace(/^.*:/, ''), status: 'paired', room: roomId };
        } else {
             connectedClients[socket.id].room = roomId;
        }

        // Notify others in room that I'm here
        socket.to(roomId).emit('peer_connected');
    });

    function clearUploads() {
        try {
            if (fs.existsSync(UPLOAD_FOLDER)) {
                // Nuke everything EXCEPT 'public' folder
                fs.readdirSync(UPLOAD_FOLDER).forEach(file => {
                    if (file === 'public') return; // Skip public folder
                    const curPath = path.join(UPLOAD_FOLDER, file);
                    fs.rmSync(curPath, { recursive: true, force: true });
                });
                console.log("Upload folder cleared (preserved public).");
            }
        } catch (err) {
            console.error("Error clearing uploads:", err);
        }
    }

    socket.on('disconnect_peer', () => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            io.to(client.room).emit('session_ended');
            clearUploads(); // Clear files on explicit disconnect
        }
        // Reset status
        if (connectedClients[socket.id]) {
            connectedClients[socket.id].status = "available";
            connectedClients[socket.id].room = null;
        }
        io.emit('update_device_list', getClientList());
    });

    // Relay upload progress to partner (Room based)
    socket.on('upload_progress', (data) => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            socket.to(client.room).emit('peer_upload_progress', data);
        }
    });

    socket.on('upload_cancelled', () => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            socket.to(client.room).emit('peer_upload_cancelled');
        }
    });

    // Clipboard Sync
    socket.on('clipboard_update', (data) => {
        // Broadcast text to EVERYONE (Simple & Fast)
        socket.broadcast.emit('clipboard_sync', data);
    });

    socket.on('save_clip', (data) => {
        const clip = { id: Date.now(), text: data.text, sender: data.sender };
        clipboardHistory.unshift(clip); // Add to top
        if (clipboardHistory.length > 20) clipboardHistory.pop(); // Limit to 20
        io.emit('history_update', clipboardHistory);
    });

    socket.on('request_history', () => {
        socket.emit('history_update', clipboardHistory);
    });

    socket.on('request_cancel_upload', () => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            socket.to(client.room).emit('stop_upload_command');
        }
    });

    // --- Activity Tracking ---
    socket.on('update_activity', (data) => {
        // Support both old string format and new object format
        const activity = typeof data === 'string' ? data : data.activity;
        const username = typeof data === 'object' ? data.username : null;

        if (connectedClients[socket.id]) {
            connectedClients[socket.id].activity = activity;
            if (username) connectedClients[socket.id].username = username;
            
            io.to('admin_room').emit('admin_update_clients', getFullClientList());
        }
    });

    // --- Admin Commands ---
    socket.on('admin_join', () => {
        const ip = socket.handshake.address.replace(/^.*:/, '');
        if (ip === '1' || ip === '127.0.0.1' || ip === '::1') {
            socket.join('admin_room');
            socket.emit('admin_update_clients', getFullClientList());
        }
    });

    socket.on('admin_wipe_clipboard', () => {
        clipboardHistory = [];
        io.emit('history_update', []);
        io.to('admin_room').emit('admin_log', 'Clipboard wiped.');
    });

    socket.on('admin_purge_public', () => {
        try {
            if (fs.existsSync(PUBLIC_UPLOAD_FOLDER)) {
                fs.readdirSync(PUBLIC_UPLOAD_FOLDER).forEach(file => {
                    fs.unlinkSync(path.join(PUBLIC_UPLOAD_FOLDER, file));
                });
                publicFileOwners = {};
                io.emit('public_files_cleared'); 
                io.to('admin_room').emit('admin_log', 'Public files purged.');
            }
        } catch (e) { console.error(e); }
    });

    socket.on('admin_shutdown', () => {
        io.to('admin_room').emit('admin_log', 'Shutting down server...');
        setTimeout(() => process.exit(0), 1000);
    });
});

// --- Start Server ---
const HOST = '0.0.0.0';
const PORT = 5001;

server.listen(PORT, HOST, () => {
    const localUrl = `http://localhost:${PORT}`;
    const networkUrl = `http://${ip.address()}:${PORT}`;
    console.log(`\n🚀 Glass P2P is Running!`);
    console.log(`----------------------------`);
    console.log(`Portal:  ${localUrl}/`);
    console.log(`Hub:     ${localUrl}/hub`);
    console.log(`Network: ${networkUrl}`);
    console.log(`----------------------------\n`);
    console.log(`Files will be saved to: ${UPLOAD_FOLDER}`);

    // Auto-open browser to HUB (Native App Experience)
    const startCmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
    exec(`${startCmd} ${localUrl}/hub`);
});
