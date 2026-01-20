const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const ip = require('ip');
const os = require('os');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const UPLOAD_FOLDER = path.join(__dirname, 'uploads');
const ALLOWED_EXTENSIONS = new Set(["txt", "pdf", "png", "jpg", "jpeg", "gif", "mp4", "zip", "rar", "exe", "iso"]); // Added more for utility

// Ensure upload folder exists
if (!fs.existsSync(UPLOAD_FOLDER)){
    fs.mkdirSync(UPLOAD_FOLDER);
}

// --- Multer Configuration (Uploads) ---
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOAD_FOLDER);
    },
    filename: (req, file, cb) => {
        // Handle unique filenames if exists
        let originalName = file.originalname;
        let filePath = path.join(UPLOAD_FOLDER, originalName);
        let name = path.parse(originalName).name;
        let ext = path.parse(originalName).ext;
        let counter = 1;

        while (fs.existsSync(filePath)) {
            let newName = `${name}_${counter}${ext}`;
            filePath = path.join(UPLOAD_FOLDER, newName);
            originalName = newName;
            counter++;
        }
        cb(null, originalName);
    }
});
const upload = multer({ storage: storage });

// --- View Engine Setup ---
app.set('view engine', 'html');
app.engine('html', require('ejs').renderFile);
app.set('views', path.join(__dirname, 'templates'));
app.use('/static', express.static(path.join(__dirname, 'static')));

// --- State ---
let connectedClients = {}; // { sid: { ip: "...", status: "available"|"paired", paired_with: "..." } }

function getClientList() {
    return Object.keys(connectedClients).map(sid => ({
        sid: sid,
        ip: connectedClients[sid].ip,
        status: connectedClients[sid].status
    }));
}

// --- Routes ---

app.get('/', (req, res) => {
    // Discovery / Scan Page
    const clientIp = req.socket.remoteAddress.replace(/^.*:/, ''); // Simple IP clean
    res.render('scan', { client_ip: clientIp }); // 'scan.html' must be updated to use EJS syntax if needed
});

app.get('/index', (req, res) => {
    // Transfer Page
    fs.readdir(UPLOAD_FOLDER, (err, files) => {
        if (err) files = [];
        // Server IP logic (simplified)
        res.render('index', { files: files });
    });
});

app.get('/downloads/:filename', (req, res) => {
    const filename = req.params.filename;
    const filePath = path.join(UPLOAD_FOLDER, filename);
    if (fs.existsSync(filePath)) {
        // High-performance streaming with 4MB buffer (Balanced for stability)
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
    
    console.log(`File uploaded: ${req.file.filename}`);
    io.emit('file_uploaded', { filename: req.file.filename }); // Broadcast to all for now
    
    res.json({ success: true, message: "Uploaded", filename: req.file.filename });
});

app.delete('/delete/:filename', (req, res) => {
    const filename = req.params.filename;
    const filePath = path.join(UPLOAD_FOLDER, filename);
    
    if (fs.existsSync(filePath)) {
        fs.unlink(filePath, (err) => {
            if (err) {
                console.error(err);
                return res.status(500).json({ success: false });
            }
            io.emit('file_deleted', { filename: filename });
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

    socket.on('disconnect', () => {
        console.log(`Client disconnected: ${socket.id}`);
        
        const client = connectedClients[socket.id];
        if (client && client.paired_with) {
            const partnerSid = client.paired_with;
            // Notify partner if they are still connected
            if (connectedClients[partnerSid]) {
                io.to(partnerSid).emit('peer_disconnected_temp');
                // We keep the partner as 'paired' in spirit, but on server we might reset to available
                // so they can accept new connections if the original user never comes back.
                connectedClients[partnerSid].status = 'available';
                connectedClients[partnerSid].paired_with = null;
            }
        }
        
        delete connectedClients[socket.id];
        io.emit('update_device_list', getClientList());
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
        fs.readdir(UPLOAD_FOLDER, (err, files) => {
            if (err) return console.error("Error reading uploads:", err);
            if (files.length === 0) return;
            
            console.log("Session ended. Clearing upload folder...");
            for (const file of files) {
                fs.unlink(path.join(UPLOAD_FOLDER, file), err => {
                    if (err) console.error(`Failed to delete ${file}:`, err);
                });
            }
        });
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

    socket.on('request_cancel_upload', () => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            socket.to(client.room).emit('stop_upload_command');
        }
    });

    socket.on('disconnect', () => {
        console.log(`Client disconnected: ${socket.id}`);
        
        const client = connectedClients[socket.id];
        if (client && client.room) {
            // Notify room that peer disconnected temporarily
            socket.to(client.room).emit('peer_disconnected_temp');
        }
        
        delete connectedClients[socket.id];
        io.emit('update_device_list', getClientList());
    });
});

// --- Start Server ---
const HOST = '0.0.0.0';
const PORT = 5001;

server.listen(PORT, HOST, () => {
    console.log(`🚀 Node.js High-Performance Server running on http://${ip.address()}:${PORT}`);
});
