const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { startServer } = require('./server');
const { startDiscovery, stopDiscovery } = require('./discovery');

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1000,
        height: 750,
        frame: false, // Frameless for that modern glassy look
        transparent: true, // Allow glassy transparency
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false, // Simplified for this prototype
        }
    });

    mainWindow.loadFile('index.html');
    
    // Developer tools - comment out for production
    // mainWindow.webContents.openDevTools();
}

app.whenReady().then(() => {
    createWindow();
    
    // Start the transfer server
    startServer();
    
    // Start auto-discovery
    startDiscovery((peer) => {
        if (mainWindow) {
            mainWindow.webContents.send('peer-found', peer);
        }
    });

    app.on('activate', function () {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', function () {
    stopDiscovery();
    if (process.platform !== 'darwin') app.quit();
});

// IPC communication for closing/minimizing custom frame
ipcMain.on('close-app', () => {
    app.quit();
});

ipcMain.on('minimize-app', () => {
    mainWindow.minimize();
});
