const socket = io();

// Global State
let peer = null;
let currentRoom = null;
let isTransferring = false;

document.addEventListener("DOMContentLoaded", () => {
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
    const pasteBtn = document.getElementById('paste-btn');
    const copyUrlBtn = document.getElementById('copy-url');
    const clearLogsBtn = document.getElementById('clear-logs');
    const statusDot = document.getElementById('status-dot');
    const statusText = document.getElementById('status-text');

    // --- Helper Functions (Scoped) ---
    function log(msg) {
        const time = new Date().toLocaleTimeString();
        statusLogDiv.innerHTML += `<div>[${time}] ${msg}</div>`;
        statusLogDiv.scrollTop = statusLogDiv.scrollHeight;
    }

    function updateStatusIndicator(state) {
        switch (state) {
            case 'waiting': statusDot.style.background = '#bbb'; statusText.textContent = 'Waiting for peer...'; break;
            case 'connected': statusDot.style.background = '#34a853'; statusText.textContent = 'Peer Connected'; break;
            case 'disconnected': statusDot.style.background = '#ea4335'; statusText.textContent = 'Peer Disconnected'; break;
            case 'error': statusDot.style.background = '#fbbc05'; statusText.textContent = 'Connection Error'; break;
        }
    }

    function formatBytes(bytes, decimals = 2) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(decimals)) + ' ' + ['Bytes', 'KB', 'MB', 'GB', 'TB'][i];
    }

    // --- Event Listeners ---

    createRoomBtn.onclick = () => socket.emit('webrtc-create-room');
    
    joinRoomBtn.onclick = () => {
        const roomCode = roomCodeInput.value.trim();
        if (roomCode) joinRoom(roomCode);
    };

    browseBtn.onclick = () => {
        if (isTransferring) return alert('Please wait for current transfer to finish.');
        fileInput.click();
    };

    clearLogsBtn.onclick = () => statusLogDiv.innerHTML = '';

    copyUrlBtn.onclick = () => {
        const roomUrl = `${window.location.origin}${window.location.pathname}?room=${currentRoom}`;
        navigator.clipboard.writeText(roomUrl).then(() => {
            const originalText = copyUrlBtn.textContent;
            copyUrlBtn.textContent = 'Copied!';
            setTimeout(() => copyUrlBtn.textContent = originalText, 2000);
        });
    };

    fileInput.onchange = (e) => {
        if (!isTransferring && e.target.files.length) handleFileSelect(e.target.files[0]);
    };

    // Paste Logic
    pasteBtn.onclick = async () => {
        if (isTransferring) return alert('Please wait...');
        if (!peer || !peer.connected) return alert('Wait for peer connection!');
        try {
            const items = await navigator.clipboard.read();
            for (const item of items) {
                if (item.types.includes('image/png')) {
                    const blob = await item.getType('image/png');
                    handleFileSelect(new File([blob], `pasted_img_${Date.now()}.png`, { type: 'image/png' }));
                    return;
                } else if (item.types.includes('text/plain')) {
                    const blob = await item.getType('text/plain');
                    handleFileSelect(new File([blob], `pasted_text_${Date.now()}.txt`, { type: 'text/plain' }));
                    return;
                }
            }
        } catch (err) { handleManualPaste(); }
    };

    // --- WebRTC Logic ---

    function joinRoom(roomCode) {
        log(`Joining room: ${roomCode}...`);
        socket.emit('webrtc-join-room', roomCode);
    }

    function handleFileSelect(file) {
        if (!peer || !peer.connected) return alert('Connect a peer first!');
        sendFile(file);
    }

    async function sendFile(file) {
        isTransferring = true;
        log(`⬆ Sending: ${file.name} (${formatBytes(file.size)})`);
        peer.send(JSON.stringify({ type: 'file-start', fileName: file.name, fileType: file.type, fileSize: file.size }));

        const chunkSize = 256 * 1024;
        let offset = 0;
        let startTime = Date.now();
        createProgressBar(`Sending ${file.name}`);

        const reader = new FileReader();
        const readNext = () => reader.readAsArrayBuffer(file.slice(offset, offset + chunkSize));

        reader.onload = (e) => {
            if (peer.destroyed) return;
            const buffer = e.target.result;
            
            // Backpressure
            if (peer._channel.bufferedAmount > 8 * 1024 * 1024) {
                setTimeout(() => { if (!peer.destroyed) sendChunk(); }, 10);
            } else {
                sendChunk();
            }

            function sendChunk() {
                peer.send(buffer);
                offset += buffer.byteLength;
                const duration = (Date.now() - startTime) / 1000;
                document.getElementById('transfer-speed').textContent = `Speed: ${formatBytes(offset/duration)}/s`;
                updateProgressBar(offset, file.size);
                if (offset < file.size) readNext();
                else {
                    peer.send(JSON.stringify({ type: 'file-end', fileName: file.name }));
                    log(`✅ Sent: ${file.name}`);
                    isTransferring = false;
                    resetProgressBar();
                }
            }
        };
        readNext();
    }

    // --- Socket Handlers ---

    socket.on('room-created', (roomCode) => { log(`Room created: ${roomCode}`); setupRoomUI(roomCode); });
    socket.on('room-joined', (roomCode) => { log(`Joined room: ${roomCode}`); setupRoomUI(roomCode); });
    socket.on('room-not-found', () => { log('Error: Room not found'); alert('Room not found'); });
    
    socket.on('start-webrtc', (users) => {
        log(`Starting WebRTC...`);
        if (peer) peer.destroy();
        peer = new SimplePeer({
            initiator: users[0] === socket.id,
            trickle: true,
            config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
        });

        peer.on('signal', data => {
            const recipient = users.find(u => u !== socket.id);
            socket.emit('webrtc-signal', { to: recipient, data });
        });

        peer.on('connect', () => { log('✅ Connected!'); updateStatusIndicator('connected'); });
        peer.on('close', () => { log('Peer closed.'); updateStatusIndicator('disconnected'); });
        peer.on('error', err => { log(`Error: ${err}`); updateStatusIndicator('error'); });

        let incomingMeta = null;
        let chunks = [];
        let received = 0;

        peer.on('data', data => {
            let msg = null;
            try { 
                const text = new TextDecoder().decode(data);
                if (text.startsWith('{')) msg = JSON.parse(text);
            } catch(e){}

            if (msg && msg.type === 'file-start') {
                incomingMeta = msg; chunks = []; received = 0;
                log(`⬇ Receiving: ${msg.fileName}`);
                createProgressBar(`Receiving ${msg.fileName}`);
            } else if (msg && msg.type === 'file-end') {
                saveFile(incomingMeta, chunks);
                log(`✅ Received: ${incomingMeta.fileName}`);
                isTransferring = false; resetProgressBar();
            } else {
                chunks.push(data);
                received += data.byteLength;
                updateProgressBar(received, incomingMeta.fileSize);
            }
        });
    });

    socket.on('webrtc-signal', data => { if (peer) peer.signal(data); });
    socket.on('peer-disconnected', () => { log('Peer disconnected.'); updateStatusIndicator('disconnected'); if(peer) peer.destroy(); peer=null; });

    // --- UI Logic ---

    function setupRoomUI(code) {
        currentRoom = code; // Fixed variable name
        roomCreationDiv.style.display = 'none';
        roomJoiningDiv.style.display = 'none';
        roomInfoDiv.style.display = 'block';
        fileTransferDiv.style.display = 'block';
        roomCodeSpan.textContent = code;
        updateStatusIndicator('waiting');
        qrCodeDiv.innerHTML = '';
        try {
            // Use SERVER_IP for network accessibility
            const port = window.location.port;
            const protocol = window.location.protocol;
            const networkUrl = `${protocol}//${SERVER_IP}:${port}/web?room=${code}`;
            
            const qr = qrcode(0, 'L');
            qr.addData(networkUrl);
            qr.make();
            qrCodeDiv.innerHTML = qr.createImgTag();
        } catch (e) {
            console.error("QR Gen Error:", e);
        }
    }

    let pBar = null;
    let pCont = null;

    function createProgressBar(label) {
        if (!pCont) {
            pCont = document.createElement('div'); pCont.className = 'progress-container';
            const t = document.createElement('div'); t.id = 'progress-title';
            pBar = document.createElement('div'); pBar.className = 'progress-bar';
            pCont.appendChild(pBar);
            fileTransferDiv.prepend(pCont); fileTransferDiv.prepend(t);
        }
        document.getElementById('progress-title').textContent = label;
        pCont.style.display = 'block'; pBar.style.width = '0%';
    }

    function updateProgressBar(cur, tot) { if(pBar) pBar.style.width = `${(cur/tot)*100}%`; }
    function resetProgressBar() { if(pCont) setTimeout(() => pCont.style.display='none', 2000); }

    function saveFile(meta, data) {
        const url = URL.createObjectURL(new Blob(data, { type: meta.fileType }));
        const div = document.createElement('div'); div.className = 'download-item';
        div.innerHTML = `<span>${meta.fileName}</span><a href="${url}" download="${meta.fileName}" class="download-link">Download</a>`;
        document.getElementById('download-links').appendChild(div);
    }

    function handleManualPaste() {
        const modal = document.createElement('div');
        modal.innerHTML = `
            <div style="position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:9999;">
                <div style="background:#222;padding:20px;border-radius:15px;text-align:center;color:white;width:300px;">
                    <h3>Paste Here</h3>
                    <div id="p-target" contenteditable="true" style="height:60px;background:#333;border:1px dashed #555;margin-bottom:15px;outline:none;padding:10px;"></div>
                    <button id="p-done" style="background:#00c6ff;border:none;padding:10px 20px;border-radius:5px;cursor:pointer;">Done</button>
                    <button id="p-cancel" style="background:transparent;border:1px solid #555;color:white;padding:10px 20px;border-radius:5px;margin-left:10px;">Cancel</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        const target = document.getElementById('p-target');
        setTimeout(() => target.focus(), 100);

        document.getElementById('p-cancel').onclick = () => modal.remove();
        document.getElementById('p-done').onclick = () => {
            const text = target.innerText.trim();
            if(text) handleFileSelect(new File([new Blob([text])], `pasted_${Date.now()}.txt`));
            modal.remove();
        };
        target.onpaste = (e) => {
            const items = e.clipboardData.items;
            for (let i=0; i<items.length; i++) {
                if (items[i].type.includes("image")) {
                    handleFileSelect(items[i].getAsFile());
                    modal.remove(); e.preventDefault(); break;
                }
            }
        };
    }

    // Auto-join from URL
    const params = new URLSearchParams(window.location.search);
    const r = params.get('room');
    if (r) { roomCodeInput.value = r; joinRoom(r); }
});