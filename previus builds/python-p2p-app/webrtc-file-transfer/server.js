const express = require('express');
const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require("socket.io");
const io = new Server(server);

app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(__dirname + '/index.html');
});

const rooms = {};

io.on('connection', (socket) => {
  console.log('a user connected');

  socket.on('create-room', () => {
    const roomCode = Math.floor(100000 + Math.random() * 900000).toString();
    rooms[roomCode] = [socket.id];
    socket.join(roomCode);
    socket.emit('room-created', roomCode);
  });

  socket.on('join-room', (roomCode) => {
    if (rooms[roomCode] && rooms[roomCode].length < 2) {
      rooms[roomCode].push(socket.id);
      socket.join(roomCode);
      socket.emit('room-joined', roomCode);
      io.to(roomCode).emit('start-webrtc', rooms[roomCode]);
    } else {
      socket.emit('room-not-found');
    }
  });

  socket.on('webrtc-signal', (payload) => {
    io.to(payload.to).emit('webrtc-signal', payload.data);
  });

  socket.on('disconnect', () => {
    console.log('user disconnected');
    for (const roomCode in rooms) {
      const index = rooms[roomCode].indexOf(socket.id);
      if (index !== -1) {
        rooms[roomCode].splice(index, 1);
        // Notify others in the room
        io.to(roomCode).emit('peer-disconnected', socket.id);
        
        if (rooms[roomCode].length === 0) {
          delete rooms[roomCode];
        }
        break;
      }
    }
  });
});

server.listen(3000, () => {
  console.log('listening on *:3000');
});
