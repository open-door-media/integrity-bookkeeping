// Serves the offline speech model to the page from one fixed address, so it is only unpacked once
const { app, protocol } = require('electron');
const path = require('path');
const fs = require('fs');

protocol.registerSchemesAsPrivileged([{ scheme: 'bloom-voice', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

app.whenReady().then(() => {
  protocol.handle('bloom-voice', () => new Response(fs.readFileSync(path.join(__dirname, 'assets', 'voice', 'en-us.tar.gz')),
    { headers: { 'Content-Type': 'application/gzip', 'Access-Control-Allow-Origin': '*' } }));
});
