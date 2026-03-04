const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const path = require('path');
const fs = require('fs');
const os = require('os');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// --- View Engine Setup ---
app.set('view engine', 'html');
app.engine('html', require('ejs').renderFile);
app.set('views', path.join(__dirname, 'templates'));
app.use('/static', express.static(path.join(__dirname, 'static')));

// Robust IP Detection for local testing
function getPrimaryIP() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        const lowerName = name.toLowerCase();
        if (lowerName.includes('vbox') || lowerName.includes('vmware') || lowerName.includes('virtual') || lowerName.includes('wsl')) continue;
        for (const net of interfaces[name]) {
            if (net.family === 'IPv4' && !net.internal) return net.address;
        }
    }
    return '127.0.0.1';
}
const PRIMARY_IP = getPrimaryIP();

const webrtcRooms = {};
const disconnectTimeouts = {};

// --- Routes ---

app.get('/', (req, res) => {
    res.render('portal');
});

app.get('/web', (req, res) => {
    // Detect the current host (e.g. localhost:3000 or my-app.onrender.com)
    // This ensures QR codes work automatically in the cloud.
    const host = req.get('host');
    const isLocal = host.includes('localhost') || host.includes('127.0.0.1');
    const displayHost = isLocal ? PRIMARY_IP : host;
    
    res.render('webrtc', { server_ip: displayHost });
});

app.get('/download', (req, res) => {
    const exePath = path.join(__dirname, 'downloads', 'Glass-P2P.exe');
    if (fs.existsSync(exePath)) {
        res.download(exePath);
    } else {
        res.status(404).send('Download not available yet.');
    }
});

// --- Socket.IO Logic (Signaling Only) ---
io.on('connection', (socket) => {
    console.log(`[${new Date().toLocaleTimeString()}] New connection: ${socket.id}`);

    socket.on('webrtc-create-room', () => {
        const roomCode = Math.floor(100000 + Math.random() * 900000).toString();
        webrtcRooms[roomCode] = [socket.id];
        socket.join(roomCode);
        socket.emit('room-created', roomCode);
    });

    socket.on('webrtc-join-room', (roomCode) => {
        if (webrtcRooms[roomCode]) {
            // Cancel cleanup if someone was reconnecting
            if (disconnectTimeouts[roomCode]) {
                clearTimeout(disconnectTimeouts[roomCode]);
                delete disconnectTimeouts[roomCode];
            }

            if (webrtcRooms[roomCode].length < 2) {
                if (!webrtcRooms[roomCode].includes(socket.id)) {
                    webrtcRooms[roomCode].push(socket.id);
                }
                socket.join(roomCode);
                socket.emit('room-joined', roomCode);
                io.to(roomCode).emit('start-webrtc', webrtcRooms[roomCode]);
            } else {
                // Allow reconnection to the same room
                socket.join(roomCode);
                socket.emit('room-joined', roomCode);
            }
        } else {
            socket.emit('room-not-found');
        }
    });

    socket.on('webrtc-signal', (payload) => {
        io.to(payload.to).emit('webrtc-signal', payload.data);
    });

    socket.on('disconnect', () => {
        for (const roomCode in webrtcRooms) {
            const index = webrtcRooms[roomCode].indexOf(socket.id);
            if (index !== -1) {
                // Don't clean up immediately (Mobile File Picker Grace Period)
                disconnectTimeouts[roomCode] = setTimeout(() => {
                    if (webrtcRooms[roomCode]) {
                        webrtcRooms[roomCode].splice(index, 1);
                        io.to(roomCode).emit('peer-disconnected', socket.id);
                        if (webrtcRooms[roomCode].length === 0) delete webrtcRooms[roomCode];
                    }
                    delete disconnectTimeouts[roomCode];
                }, 10000); // 10 second grace period
                break;
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`🌍 WEB APP running at http://localhost:${PORT}`);
});
