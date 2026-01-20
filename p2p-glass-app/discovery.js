const mdns = require('multicast-dns')();
const ip = require('ip');
const os = require('os');

const SERVICE_NAME = 'glass-p2p-transfer';
const DEVICE_NAME = os.hostname();
const LOCAL_IP = ip.address();

console.log(`Starting discovery service on ${LOCAL_IP}`);

function startDiscovery(onPeerFound) {
    // 1. Respond to queries
    mdns.on('query', (query) => {
        if (query.questions.some(q => q.name === SERVICE_NAME)) {
            mdns.respond({
                answers: [{
                    name: SERVICE_NAME,
                    type: 'TXT',
                    ttl: 300,
                    data: JSON.stringify({
                        name: DEVICE_NAME,
                        ip: LOCAL_IP,
                        port: 5005
                    })
                }]
            });
        }
    });

    // 2. Broadcast presence (Advertise self)
    const advertise = () => {
        mdns.respond({
            answers: [{
                name: SERVICE_NAME,
                type: 'TXT',
                ttl: 300,
                data: JSON.stringify({
                    name: DEVICE_NAME,
                    ip: LOCAL_IP,
                    port: 5005
                })
            }]
        });
    };

    // 3. Search for others (Query)
    const search = () => {
        mdns.query([{ name: SERVICE_NAME, type: 'TXT' }]);
    };

    // Initial burst to find/announce quickly
    advertise();
    search();
    setTimeout(advertise, 1000);
    setTimeout(search, 1000);

    // Regular interval
    const interval = setInterval(() => {
        search();
        // Occasionally re-advertise to keep alive
        if (Math.random() > 0.5) advertise();
    }, 3000);

    // Listen for responses
    mdns.on('response', (response) => {
        response.answers.forEach(answer => {
            if (answer.name === SERVICE_NAME && answer.type === 'TXT') {
                try {
                    const data = JSON.parse(answer.data.toString());
                    if (data.ip !== LOCAL_IP) { // Don't discover ourselves
                        onPeerFound(data);
                    }
                } catch (e) {
                    console.error('Failed to parse discovery data:', e);
                }
            }
        });
    });

    return interval;
}

function stopDiscovery() {
    mdns.destroy();
}

module.exports = { startDiscovery, stopDiscovery };
