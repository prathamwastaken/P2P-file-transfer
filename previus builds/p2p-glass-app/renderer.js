const { ipcRenderer } = require('electron');

// UI Elements
const closeBtn = document.getElementById('close-btn');
const minimizeBtn = document.getElementById('minimize-btn');
const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const deviceList = document.getElementById('device-list');
const statusLog = document.getElementById('status-log');

// State
let discoveredPeers = new Map();
let selectedPeer = null;

// Helper: Log
function log(msg) {
    const time = new Date().toLocaleTimeString();
    statusLog.innerHTML += `<div>[${time}] ${msg}</div>`;
    statusLog.scrollTop = statusLog.scrollHeight;
}

// Window Controls
closeBtn.onclick = () => ipcRenderer.send('close-app');
minimizeBtn.onclick = () => ipcRenderer.send('minimize-app');

// Drag and Drop
dropArea.onclick = () => fileInput.click();

dropArea.ondragover = (e) => {
    e.preventDefault();
    dropArea.classList.add('drag-over');
};

dropArea.ondragleave = () => {
    dropArea.classList.remove('drag-over');
};

dropArea.ondrop = (e) => {
    e.preventDefault();
    dropArea.classList.remove('drag-over');
    const files = e.dataTransfer.files;
    handleFiles(files);
};

fileInput.onchange = () => {
    handleFiles(fileInput.files);
};

async function handleFiles(files) {
    if (files.length === 0) return;
    if (!selectedPeer) {
        log('❌ Please select a device first!');
        return;
    }

    for (const file of files) {
        log(`⬆ Sending ${file.name}...`);
        const formData = new FormData();
        formData.append('file', file);

        try {
            const response = await fetch(`http://${selectedPeer.ip}:${selectedPeer.port}/upload`, {
                method: 'POST',
                body: formData
            });

            if (response.ok) {
                log(`✅ ${file.name} sent successfully!`);
            } else {
                log(`❌ Failed to send ${file.name}`);
            }
        } catch (err) {
            log(`❌ Error sending ${file.name}: ${err.message}`);
        }
    }
}

// Peer Discovery
ipcRenderer.on('peer-found', (event, peer) => {
    if (!discoveredPeers.has(peer.ip)) {
        log(`✨ Found device: ${peer.name}`);
        discoveredPeers.set(peer.ip, peer);
        updateDeviceList();
    }
});

function updateDeviceList() {
    deviceList.innerHTML = '';
    if (discoveredPeers.size === 0) {
        deviceList.innerHTML = '<div class="searching-text">Searching for devices...</div>';
        return;
    }

    discoveredPeers.forEach(peer => {
        const isSelected = selectedPeer && selectedPeer.ip === peer.ip;
        const card = document.createElement('div');
        card.className = `device-card ${isSelected ? 'active' : ''}`;
        card.innerHTML = `
            <div class="device-icon">💻</div>
            <div class="device-name">${peer.name}</div>
            <div style="font-size: 10px; opacity: 0.5;">${peer.ip}</div>
        `;
        card.onclick = () => {
            selectedPeer = peer;
            updateDeviceList(); // Re-render to update 'active' class
            log(`🎯 Target set to: ${peer.name}`);
        };
        deviceList.appendChild(card);
    });
}

// Initial Log
log('🚀 App started. Ready to transfer.');
log('📡 Discovery active...');
