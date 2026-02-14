const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const ip = require('ip');

const multer = require('multer');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = 5005;
const UPLOAD_DIR = path.join(os.homedir(), 'Downloads', 'P2P_Glass_Received');

// Configure Multer
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, file.originalname)
});
const upload = multer({ storage });

function startServer() {
    // Basic route to check if server is alive
    app.get('/ping', (req, res) => {
        res.send('pong');
    });

    // Upload route
    app.post('/upload', upload.single('file'), (req, res) => {
        console.log('Received file:', req.file.originalname);
        res.send('File received');
    });

    // High-speed download route
    app.get('/download/:filename', (req, res) => {
        const filePath = path.join(UPLOAD_DIR, req.params.filename);
        if (fs.existsSync(filePath)) {
            res.download(filePath);
        } else {
            res.status(404).send('File not found');
        }
    });

    io.on('connection', (socket) => {
        console.log('Client connected:', socket.id);

        socket.on('file-metadata', (metadata) => {
            // Received metadata about an incoming file
            console.log('Incoming file metadata:', metadata);
            socket.broadcast.emit('incoming-file', {
                ...metadata,
                senderId: socket.id,
                senderIp: socket.handshake.address
            });
        });

        socket.on('disconnect', () => {
            console.log('Client disconnected');
        });
    });

    server.listen(PORT, '0.0.0.0', () => {
        console.log(`Transfer server running at http://${ip.address()}:${PORT}`);
    });
}

module.exports = { startServer };
