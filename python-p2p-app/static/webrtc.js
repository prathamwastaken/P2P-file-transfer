const socket = io();

// UI Elements
const createRoomBtn = document.getElementById('create-room');
const joinRoomBtn = document.getElementById('join-room');
const roomCodeInput = document.getElementById('room-code-input');
const roomInfoDiv = document.getElementById('room-info');
const roomCodeSpan = document.getElementById('room-code');
const qrCodeDiv = document.getElementById('qr-code');
const fileTransferDiv = document.getElementById('file-transfer');
const roomCreationDiv = document.getElementById('room-creation');
const roomJoiningDiv = document.getElementById('room-joining');
const statusLogDiv = document.getElementById('status-log');
const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const browseBtn = document.getElementById('browse-btn');
const copyUrlBtn = document.getElementById('copy-url');
const clearLogsBtn = document.getElementById('clear-logs');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');

// Global Variables
let peer = null;
let currentRoom = null;
let isTransferring = false;

// Helper for Logging
function log(msg) {
    const time = new Date().toLocaleTimeString();
    statusLogDiv.innerHTML += `<div>[${time}] ${msg}</div>`;
    statusLogDiv.scrollTop = statusLogDiv.scrollHeight;
    console.log(`[${time}] ${msg}`);
}

// Clear Logs
clearLogsBtn.addEventListener('click', () => {
    statusLogDiv.innerHTML = '';
});

// Browse button
browseBtn.addEventListener('click', () => {
    if (isTransferring) return alert('Please wait for current transfer to finish.');
    fileInput.click();
});

// Copy URL
copyUrlBtn.addEventListener('click', () => {
    const roomUrl = `${window.location.origin}${window.location.pathname}?room=${currentRoom}`;
    navigator.clipboard.writeText(roomUrl).then(() => {
        const originalText = copyUrlBtn.textContent;
        copyUrlBtn.textContent = 'Copied!';
        setTimeout(() => copyUrlBtn.textContent = originalText, 2000);
    });
});

// Drag and Drop
['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    dropArea.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
    }, false);
});

['dragenter', 'dragover'].forEach(eventName => {
    dropArea.addEventListener(eventName, () => {
        if (!isTransferring) dropArea.classList.add('drag-over');
    }, false);
});

['dragleave', 'drop'].forEach(eventName => {
    dropArea.addEventListener(eventName, () => dropArea.classList.remove('drag-over'), false);
});

dropArea.addEventListener('drop', (e) => {
    if (isTransferring) return alert('Please wait for current transfer to finish.');
    const files = e.dataTransfer.files;
    if (files.length) {
        handleFileSelect(files[0]);
    }
});

fileInput.addEventListener('change', (e) => {
    if (isTransferring) return;
    if (e.target.files.length) {
        handleFileSelect(e.target.files[0]);
    }
});

function handleFileSelect(file) {
    if (!peer || !peer.connected) {
        alert('Wait for peer connection!');
        return;
    }
    sendFile(file);
}


// Initialize
window.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const room = urlParams.get('room');
    if (room) {
        roomCodeInput.value = room;
        joinRoom(room);
    }
});

// Event Listeners
createRoomBtn.addEventListener('click', () => {
    socket.emit('webrtc-create-room'); // Namespace this event
});

joinRoomBtn.addEventListener('click', () => {
    const roomCode = roomCodeInput.value;
    if (roomCode) joinRoom(roomCode);
});

function joinRoom(roomCode) {
    log(`Joining room: ${roomCode}...`);
    socket.emit('webrtc-join-room', roomCode); // Namespace this event
}

// Socket Events
socket.on('room-created', (roomCode) => {
    log(`Room created: ${roomCode}`);
    setupRoomUI(roomCode);
});

socket.on('room-joined', (roomCode) => {
    log(`Joined room: ${roomCode}`);
    setupRoomUI(roomCode);
});

socket.on('room-not-found', () => {
    log('Error: Room not found');
    alert('Room not found');
});

socket.on('start-webrtc', (roomUsers) => {
    log(`Starting WebRTC. Users: ${roomUsers.length}`);
    const initiator = roomUsers[0] === socket.id;
    startPeerConnection(initiator, roomUsers);
});

socket.on('webrtc-signal', (data) => {
    // log('Received WebRTC signal from signaling server');
    if (peer) peer.signal(data);
});

socket.on('peer-disconnected', () => {
    log('⚠️ Peer disconnected.');
    updateStatusIndicator('disconnected');
    if (peer) {
        peer.destroy();
        peer = null;
    }
    isTransferring = false;
});

function setupRoomUI(roomCode) {
    currentRoom = roomCode;
    roomCreationDiv.style.display = 'none';
    roomJoiningDiv.style.display = 'none';
    roomInfoDiv.style.display = 'block';
    fileTransferDiv.style.display = 'block';
    roomCodeSpan.textContent = roomCode;
    roomCodeSpan.style.cursor = 'pointer';
    roomCodeSpan.title = 'Click to copy room code';
    roomCodeSpan.onclick = () => {
        navigator.clipboard.writeText(roomCode).then(() => {
            const originalColor = roomCodeSpan.style.color;
            roomCodeSpan.style.color = '#34a853';
            setTimeout(() => roomCodeSpan.style.color = originalColor, 1000);
        });
    };
    updateStatusIndicator('waiting');
    
    // Generate QR Code
    const roomUrl = `${window.location.origin}${window.location.pathname}?room=${roomCode}`;
    qrCodeDiv.innerHTML = '';
    try {
        const qr = qrcode(0, 'L');
        qr.addData(roomUrl);
        qr.make();
        qrCodeDiv.innerHTML = qr.createImgTag();
    } catch (e) {
        log('Error generating QR code');
    }
}

// WebRTC Logic
function startPeerConnection(initiator, roomUsers) {
    if (peer) {
        log('Peer connection already exists. Destroying old one.');
        peer.destroy();
    }

    peer = new SimplePeer({
        initiator: initiator,
        trickle: true,
        config: {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' },
                { urls: 'stun:stun3.l.google.com:19302' },
                { urls: 'stun:stun4.l.google.com:19302' },
                { urls: 'stun:stun.services.mozilla.com' },
                { urls: 'stun:global.stun.twilio.com:3478' }
            ]
        }
    });

    peer.on('signal', (data) => {
        // log('Generated WebRTC signal');
        const recipient = roomUsers.find(user => user !== socket.id);
        socket.emit('webrtc-signal', { to: recipient, data });
    });

    peer.on('connect', () => {
        log('✅ Peer connection ESTABLISHED!');
        updateStatusIndicator('connected');
        
        // Send a test message
        peer.send(JSON.stringify({ type: 'hello', text: 'HELLO_FROM_PEER' }));
    });

    peer.on('error', (err) => {
        log(`❌ Peer error: ${err.message || err}`);
        updateStatusIndicator('error');
    });

    peer.on('close', () => {
        log('Peer connection closed.');
        updateStatusIndicator('disconnected');
    });

    // Data Handling
    let incomingFileInfo = null;
    let incomingFileChunks = [];
    let bytesReceived = 0;
    let transferStartTime = 0;

    peer.on('data', (data) => {
        try {
            // Check if data is metadata (JSON string)
            let textData = null;
            if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
                try {
                    textData = new TextDecoder('utf-8').decode(data);
                } catch (e) {}
            }

            // Attempt to parse as JSON
            let message = null;
            if (textData && textData.startsWith('{')) {
                try {
                    const parsed = JSON.parse(textData);
                    if (parsed && parsed.type) {
                        message = parsed;
                    }
                } catch (e) {}
            }

            if (message) {
                handleControlMessage(message);
            } else {
                handleBinaryChunk(data);
            }

        } catch (err) {
            log(`Error processing data: ${err}`);
        }
    });

    function handleControlMessage(msg) {
        if (msg.type === 'hello') {
            log(`Peer says: ${msg.text}`);
        } else if (msg.type === 'file-start') {
            isTransferring = true;
            incomingFileInfo = msg;
            incomingFileChunks = [];
            bytesReceived = 0;
            transferStartTime = Date.now();
            log(`⬇ Receiving: ${msg.fileName} (${formatBytes(msg.fileSize)})`);
            createProgressBar(msg.fileName);
        } else if (msg.type === 'file-end') {
            log(`✅ Finished receiving: ${msg.fileName}`);
            saveFile(incomingFileInfo, incomingFileChunks);
            incomingFileInfo = null;
            incomingFileChunks = [];
            isTransferring = false;
            resetProgressBar();
            document.getElementById('transfer-speed').textContent = '';
        }
    }

    function handleBinaryChunk(data) {
        if (!incomingFileInfo) return;
        
        incomingFileChunks.push(data);
        bytesReceived += data.byteLength;
        
        const now = Date.now();
        const duration = (now - transferStartTime) / 1000;
        if (duration > 0) {
            const speed = bytesReceived / duration;
            document.getElementById('transfer-speed').textContent = `Speed: ${formatBytes(speed)}/s`;
        }
        
        updateProgressBar(bytesReceived, incomingFileInfo.fileSize);
    }
}

// File Sending Logic
async function sendFile(file) {
    if (!file) return;
    if (!peer || !peer.connected) return alert('Wait for peer connection!');
    
    isTransferring = true;
    log(`⬆ Sending: ${file.name} (${formatBytes(file.size)})`);
    
    // 1. Send Metadata
    peer.send(JSON.stringify({
        type: 'file-start',
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size
    }));

    // 2. Send Chunks
    const chunkSize = 256 * 1024; // 256KB
    let offset = 0;
    let transferStartTime = Date.now();
    
    // Create UI for sender
    createProgressBar(`Sending ${file.name}`);

    // Read and send loop using backpressure
    const reader = new FileReader();
    
    function readNextChunk() {
        const slice = file.slice(offset, offset + chunkSize);
        reader.readAsArrayBuffer(slice);
    }

    reader.onload = (e) => {
        if (peer.destroyed) {
            isTransferring = false;
            return;
        }
        
        const buffer = e.target.result; // ArrayBuffer
        
        // Optimized Backpressure
        const HIGH_WATER_MARK = 8 * 1024 * 1024; // 8MB
        const LOW_WATER_MARK = 1 * 1024 * 1024;  // 1MB

        if (peer._channel.bufferedAmount > HIGH_WATER_MARK) {
             const wait = setInterval(() => {
                 if (peer.destroyed || !peer._channel || peer._channel.bufferedAmount < LOW_WATER_MARK) {
                     clearInterval(wait);
                     if (!peer.destroyed) sendAndContinue();
                     else isTransferring = false;
                 }
             }, 1);
             return;
        }

        sendAndContinue();

        function sendAndContinue() {
            try {
                peer.send(buffer);
                offset += buffer.byteLength;
                
                const now = Date.now();
                const duration = (now - transferStartTime) / 1000;
                if (duration > 0) {
                    const speed = offset / duration;
                    document.getElementById('transfer-speed').textContent = `Speed: ${formatBytes(speed)}/s`;
                }

                updateProgressBar(offset, file.size);
                
                if (offset < file.size) {
                    readNextChunk();
                } else {
                    finishSend();
                }
            } catch (err) {
                log(`❌ Send error: ${err.message}`);
                isTransferring = false;
            }
        }
    };

    function finishSend() {
        peer.send(JSON.stringify({ type: 'file-end', fileName: file.name }));
        log(`✅ Sent complete: ${file.name}`);
        isTransferring = false;
        resetProgressBar();
        document.getElementById('transfer-speed').textContent = '';
    }

    readNextChunk();
}


// UI Helpers
let progressBar = null;
let progressContainer = null;

function createProgressBar(label) {
    if (!progressContainer) {
        progressContainer = document.createElement('div');
        progressContainer.className = 'progress-container';
        progressContainer.style.display = 'block';
        
        const title = document.createElement('div');
        title.id = 'progress-title';
        title.textContent = label;
        
        progressBar = document.createElement('div');
        progressBar.className = 'progress-bar';
        
        progressContainer.appendChild(progressBar);
        fileTransferDiv.insertBefore(title, fileTransferDiv.firstChild);
        fileTransferDiv.insertBefore(progressContainer, fileTransferDiv.firstChild.nextSibling);
    } else {
        document.getElementById('progress-title').textContent = label;
        progressContainer.style.display = 'block';
        progressBar.style.width = '0%';
    }
}

function updateProgressBar(current, total) {
    if (progressBar) {
        const percent = (current / total) * 100;
        progressBar.style.width = `${percent}%`;
    }
}

function resetProgressBar() {
    if (progressContainer) {
        setTimeout(() => {
            progressContainer.style.display = 'none';
        }, 2000);
    }
}

function saveFile(meta, chunks) {
    const blob = new Blob(chunks, { type: meta.fileType });
    const url = URL.createObjectURL(blob);
    
    const downloadLinksDiv = document.getElementById('download-links');
    const item = document.createElement('div');
    item.className = 'download-item';
    item.innerHTML = `
        <span>${meta.fileName} (${formatBytes(meta.fileSize)})</span>
        <a href="${url}" download="${meta.fileName}" class="download-link">Download</a>
    `;
    downloadLinksDiv.appendChild(item);
    
    // Auto-click for convenience (optional, might be blocked)
    // const a = item.querySelector('a');
    // a.click();
}

function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

function updateStatusIndicator(state) {
    switch (state) {
        case 'waiting':
            statusDot.style.background = '#bbb';
            statusText.textContent = 'Waiting for peer...';
            break;
        case 'connected':
            statusDot.style.background = '#34a853';
            statusText.textContent = 'Peer Connected';
            break;
        case 'disconnected':
            statusDot.style.background = '#ea4335';
            statusText.textContent = 'Peer Disconnected';
            break;
        case 'error':
            statusDot.style.background = '#fbbc05';
            statusText.textContent = 'Connection Error';
            break;
    }
}
