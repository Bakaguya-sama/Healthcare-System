// Local synthetic WebRTC relay smoke. Never print ICE servers, candidates or SDP.
const path = require('node:path');
const fs = require('node:fs');
process.loadEnvFile(path.resolve(__dirname, '../.env'));
const pnpmDir = path.resolve(__dirname, '../../../node_modules/.pnpm');
const playwrightDir = fs.readdirSync(pnpmDir).find((name) => name.startsWith('playwright-core@'));
if (!playwrightDir) throw new Error('playwright-core is required for the local relay test');
const { chromium } = require(path.join(pnpmDir, playwrightDir, 'node_modules/playwright-core'));

const split = (value) => (value || '').split(',').map((s) => s.trim()).filter(Boolean);
async function main() {
  const stun = split(process.env.RTC_METERED_STUN_URLS);
  const turn = split(process.env.RTC_METERED_TURN_URLS);
  const username = process.env.RTC_METERED_TURN_USERNAME;
  const credential = process.env.RTC_METERED_TURN_CREDENTIAL;
  if (!turn.length || !username || !credential) throw new Error('Metered configuration missing in apps/api/.env');
  const browserPath = process.env.RTC_TEST_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  if (!fs.existsSync(browserPath)) throw new Error('Set RTC_TEST_BROWSER to an installed Chromium browser');
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage();
    const result = await page.evaluate(async ({ stun, turn, username, credential }) => {
      const iceServers = [...(stun.length ? [{ urls: stun }] : []), { urls: turn, username, credential }];
      const a = new RTCPeerConnection({ iceServers, iceTransportPolicy: 'relay' });
      const b = new RTCPeerConnection({ iceServers, iceTransportPolicy: 'relay' });
      const pendingA = [], pendingB = [];
      let frame = 0;
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 240;
      const ctx = canvas.getContext('2d');
      const timer = setInterval(() => { ctx.fillStyle = `hsl(${frame++ % 360},80%,50%)`; ctx.fillRect(0, 0, 320, 240); }, 50);
      const stream = canvas.captureStream(15);
      stream.getTracks().forEach((track) => a.addTrack(track, stream));
      a.onicecandidate = ({ candidate }) => { if (candidate) pendingB.push(candidate); };
      b.onicecandidate = ({ candidate }) => { if (candidate) pendingA.push(candidate); };
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      try {
        await a.setLocalDescription(await a.createOffer());
        await b.setRemoteDescription(a.localDescription);
        await b.setLocalDescription(await b.createAnswer());
        await a.setRemoteDescription(b.localDescription);
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline) {
          while (pendingA.length) await a.addIceCandidate(pendingA.shift());
          while (pendingB.length) await b.addIceCandidate(pendingB.shift());
          if (a.connectionState === 'failed' || b.connectionState === 'failed') throw new Error('Peer connection failed');
          const stats = await b.getStats();
          let bytes = 0, frames = 0, localType, remoteType;
          stats.forEach((r) => {
            if (r.type === 'inbound-rtp' && r.kind === 'video') { bytes += r.bytesReceived || 0; frames += r.framesDecoded || 0; }
            if (r.type === 'transport' && r.selectedCandidatePairId) {
              const pair = stats.get(r.selectedCandidatePairId);
              if (pair) { localType = stats.get(pair.localCandidateId)?.candidateType; remoteType = stats.get(pair.remoteCandidateId)?.candidateType; }
            }
          });
          if (localType === 'relay' && remoteType === 'relay' && bytes > 0 && frames > 0)
            return { outcome: 'PASS', localCandidateType: localType, remoteCandidateType: remoteType, receivedVideoBytes: bytes, decodedVideoFrames: frames };
          await wait(200);
        }
        return { outcome: 'TIMEOUT', callerState: a.connectionState, calleeState: b.connectionState };
      } finally { clearInterval(timer); stream.getTracks().forEach((track) => track.stop()); a.close(); b.close(); }
    }, { stun, turn, username, credential });
    process.stdout.write(JSON.stringify(result) + '\n');
    if (result.outcome !== 'PASS') process.exitCode = 1;
  } finally { await browser.close(); }
}
main().catch(() => { process.stderr.write('Relay test failed; check configuration, browser, network and provider status.\n'); process.exitCode = 1; });
