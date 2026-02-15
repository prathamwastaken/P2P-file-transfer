const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const multer = require('multer');
const path = require('path');
const fs = require('fs');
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

// Robust IP Detection
function getPrimaryIP() {
    const interfaces = os.networkInterfaces();
    let fallbackIP = '127.0.0.1';
    
    for (const name of Object.keys(interfaces)) {
        const lowerName = name.toLowerCase();
        // Ignore virtual adapters
        if (lowerName.includes('vbox') || 
            lowerName.includes('vmware') || 
            lowerName.includes('virtual') || 
            lowerName.includes('wsl') ||
            lowerName.includes('pseudo')) continue;

        for (const net of interfaces[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                // Prioritize 192.168.x.x addresses
                if (net.address.startsWith('192.168.')) return net.address;
                fallbackIP = net.address;
            }
        }
    }
    return fallbackIP;
}

const PRIMARY_IP = getPrimaryIP();

// --- Multer Configuration (Private P2P) ---
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const roomId = req.query.room;
        if (!roomId) return cb(new Error("Missing room ID"));
        const roomDir = path.join(UPLOAD_FOLDER, roomId);
        if (!fs.existsSync(roomDir)) fs.mkdirSync(roomDir, { recursive: true });
        cb(null, roomDir);
    },
    filename: (req, file, cb) => cb(null, file.originalname)
});
const upload = multer({ storage: storage, limits: { fileSize: 10 * 1024 * 1024 * 1024 } });

// --- Multer Configuration (Public Share) ---
const publicStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, PUBLIC_UPLOAD_FOLDER),
    filename: (req, file, cb) => cb(null, file.originalname)
});
const publicUpload = multer({ storage: publicStorage });

// --- View Engine ---
app.set('view engine', 'html');
app.engine('html', require('ejs').renderFile);
app.set('views', path.join(__dirname, 'templates'));
app.use('/static', express.static(path.join(__dirname, 'static')));

// --- State ---
let connectedClients = {}; 
let clipboardHistory = []; 
let publicFileOwners = {};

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

app.get('/', (req, res) => res.render('hub', { server_ip: PRIMARY_IP }));

app.get('/p2p', (req, res) => {
    const clientIp = req.socket.remoteAddress.replace(/^.*:/, ''); 
    res.render('p2p_scan', { client_ip: clientIp, server_ip: PRIMARY_IP });
});

app.get('/clipboard', (req, res) => res.render('clipboard'));

app.get('/public', (req, res) => {
    const files = fs.readdirSync(PUBLIC_UPLOAD_FOLDER);
    res.render('public', { files: files });
});

app.get('/admin', (req, res) => {
    const clientIp = req.socket.remoteAddress;
    if (clientIp.includes('127.0.0.1') || clientIp === '::1') {
        res.render('admin');
    } else {
        res.status(403).send('Admin access limited to local host.');
    }
});

app.get('/index', (req, res) => {
    const roomId = req.query.room;
    if (!roomId) return res.redirect('/p2p');
    const roomDir = path.join(UPLOAD_FOLDER, roomId);
    if (!fs.existsSync(roomDir)) return res.render('index', { files: [], roomId: roomId });
    fs.readdir(roomDir, (err, files) => {
        res.render('index', { files: files || [], roomId: roomId });
    });
});

app.get('/downloads/:room/:filename', (req, res) => {
    const filePath = path.join(UPLOAD_FOLDER, req.params.room, req.params.filename);
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Disposition', `attachment; filename="${req.params.filename}"`);
        fs.createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 }).pipe(res);
    } else {
        res.status(404).send('File not found');
    }
});

app.get('/public/download/:filename', (req, res) => {
    const filePath = path.join(PUBLIC_UPLOAD_FOLDER, req.params.filename);
    if (fs.existsSync(filePath)) res.download(filePath);
    else res.status(404).send('Not found');
});

app.post('/upload', (req, res) => {
    upload.single('file')(req, res, (err) => {
        if (err) return res.status(400).json({ success: false, error: err.message });
        if (!req.file) return res.status(400).json({ success: false, error: "No file" });
        io.to(req.query.room).emit('file_uploaded', { filename: req.file.filename });
        res.json({ success: true, filename: req.file.filename });
    });
});

app.post('/public/upload', publicUpload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file" });
    publicFileOwners[req.file.filename] = req.body.uploader || 'Anonymous';
    io.emit('public_file_added', { filename: req.file.filename, uploader: publicFileOwners[req.file.filename] });
    res.json({ success: true });
});

app.delete('/delete/:room/:filename', (req, res) => {
    const filePath = path.join(UPLOAD_FOLDER, req.params.room, req.params.filename);
    if (fs.existsSync(filePath)) {
        fs.unlink(filePath, (err) => {
            if (!err) io.to(req.params.room).emit('file_deleted', { filename: req.params.filename });
            res.json({ success: !err });
        });
    } else res.status(404).json({ error: "Not found" });
});

app.delete('/public/delete/:filename', (req, res) => {
    const filename = req.params.filename;
    const isHost = req.socket.remoteAddress.includes('127.0.0.1') || req.socket.remoteAddress === '::1';
    if (isHost || publicFileOwners[filename] === req.query.requester) {
        const filePath = path.join(PUBLIC_UPLOAD_FOLDER, filename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            delete publicFileOwners[filename];
            io.emit('public_file_deleted', { filename: filename, deleter: isHost ? 'Host' : req.query.requester });
            res.json({ success: true });
        } else res.status(404).send('Not found');
    } else res.status(403).send('Denied');
});

// --- Socket.IO ---
io.on('connection', (socket) => {
    const clientIp = socket.handshake.address.replace(/^.*:/, '');
    connectedClients[socket.id] = { ip: clientIp, status: "available", activity: "Connected" };
    io.emit('update_device_list', getClientList());

    socket.on('join_transfer_room', (data) => {
        socket.join(data.room);
        if (connectedClients[socket.id]) connectedClients[socket.id].room = data.room;
        socket.to(data.room).emit('peer_connected');
    });

    socket.on('disconnect', () => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            socket.to(client.room).emit('peer_disconnected_temp');
            socket.to(client.room).emit('peer_upload_cancelled');
        }
        delete connectedClients[socket.id];
        if (Object.keys(connectedClients).length === 0) clipboardHistory = [];
        io.emit('update_device_list', getClientList());
    });

    socket.on('disconnect_peer', () => {
        const client = connectedClients[socket.id];
        if (client && client.room) {
            const roomId = client.room;
            socket.to(roomId).emit('session_ended');
            
            // Set both back to available
            Object.keys(connectedClients).forEach(sid => {
                if (connectedClients[sid].room === roomId) {
                    connectedClients[sid].status = "available";
                    connectedClients[sid].room = null;
                }
            });
            
            socket.leave(roomId);
            io.emit('update_device_list', getClientList());
        }
    });

    socket.on('request_device_list', () => {
        socket.emit('update_device_list', getClientList());
    });

    socket.on('request_connection', (data) => {
        if (connectedClients[data.target_sid]) {
            io.to(data.target_sid).emit('connection_requested', { requester_ip: connectedClients[socket.id].ip, requester_sid: socket.id });
        }
    });

    socket.on('accept_connection', (data) => {
        if (connectedClients[data.requester_sid]) {
            const roomId = Math.random().toString(36).substring(2, 15);
            connectedClients[socket.id].status = "paired";
            connectedClients[data.requester_sid].status = "paired";
            io.to(data.requester_sid).emit('redirect_to_room', { room: roomId });
            socket.emit('redirect_to_room', { room: roomId });
            io.emit('update_device_list', getClientList());
        }
    });

    socket.on('update_activity', (data) => {
        if (connectedClients[socket.id]) {
            connectedClients[socket.id].activity = typeof data === 'string' ? data : data.activity;
            if (data.username) connectedClients[socket.id].username = data.username;
            io.to('admin_room').emit('admin_update_clients', getFullClientList());
        }
    });

    socket.on('admin_join', () => {
        const ip = socket.handshake.address.replace(/^.*:/, '');
        if (ip === '1' || ip === '127.0.0.1' || ip === '::1') {
            socket.join('admin_room');
            socket.emit('admin_update_clients', getFullClientList());
        }
    });

    socket.on('admin_wipe_clipboard', () => { clipboardHistory = []; io.emit('history_update', []); });
    socket.on('admin_purge_public', () => {
        fs.readdirSync(PUBLIC_UPLOAD_FOLDER).forEach(f => { if(f !== '.gitkeep') fs.unlinkSync(path.join(PUBLIC_UPLOAD_FOLDER, f)); });
        publicFileOwners = {};
        io.emit('public_files_cleared');
    });
    socket.on('admin_shutdown', () => setTimeout(() => process.exit(0), 1000));

    socket.on('clipboard_update', (data) => socket.broadcast.emit('clipboard_sync', data));
    socket.on('save_clip', (data) => {
        clipboardHistory.unshift({ id: Date.now(), text: data.text, sender: data.sender });
        if (clipboardHistory.length > 20) clipboardHistory.pop();
        io.emit('history_update', clipboardHistory);
    });
    socket.on('request_history', () => socket.emit('history_update', clipboardHistory));
    socket.on('upload_progress', (data) => {
        if (connectedClients[socket.id].room) socket.to(connectedClients[socket.id].room).emit('peer_upload_progress', data);
    });
});

const PORT = 5001;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚀 Glass P2P (Local) running at http://${PRIMARY_IP}:${PORT}`);
    const startCmd = process.platform === 'win32' ? 'start' : 'xdg-open';
    exec(`${startCmd} http://localhost:${PORT}`);
});
