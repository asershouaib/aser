CRATE ARENA - REMOTE 2-PLAYER ONLINE TEST

This package is configured for a public Node.js web service. Your friend does NOT need to be on your Wi-Fi.

FILES
- public/index.html: the game client with 1-player and 2-player online modes
- server.js: Socket.IO room and match server
- package.json: Node.js app definition
- render.yaml: deployment configuration for Render

IMPORTANT
The server must be deployed to a public host before your friend can connect from another house/network. Do not share a localhost URL or your private home IP. After deployment, both players open the same HTTPS URL supplied by the host.

DEPLOY WITH RENDER (guided setup)
1. Extract this ZIP to a folder.
2. Create a Git repository for the extracted folder. The files server.js, package.json, render.yaml, and the public folder must be at the repository root.
3. Push/upload those files to a GitHub repository. A private repository is fine if you authorize Render to access it.
4. In Render, choose New -> Blueprint and connect that repository. Render reads render.yaml and creates the web service.
5. Confirm the service settings and deploy. Wait for the deploy to finish successfully.
6. Open the service's public HTTPS address ending in onrender.com. The /healthz endpoint should return JSON with ok:true.
7. Both you and your friend open that exact same HTTPS address.
8. You choose PLAY -> 2 PLAYER ONLINE -> CREATE ROOM. Send your friend the five-character room code.
9. Your friend chooses PLAY -> 2 PLAYER ONLINE -> JOIN ROOM and enters the code.

ALTERNATIVE MANUAL SETUP
If you create a Web Service manually instead of using the Blueprint:
- Runtime: Node
- Build command: npm install
- Start command: npm start
- Health check path: /healthz
- Keep the service's public URL enabled.
The server reads the PORT environment variable and binds to 0.0.0.0. Socket.IO uses the same HTTPS origin as the game page, so no separate WebSocket URL is needed.

FREE HOSTING NOTES
Free web services can sleep after inactivity. The first visit after a sleep can take around a minute to wake up. Render documents that free web services spin down after 15 minutes without inbound HTTP requests or WebSocket messages. Existing WebSocket activity can keep the service active. For a casual test, this should be fine, but allow for a wake-up delay before joining.

WHAT IS INCLUDED IN THIS TEST BUILD
- 1-player mode: original single-player wave game.
- 2-player online: early 1v1 duel with room codes, player movement, weapon selection, shooting, server-checked hits/damage, kill count, and respawns.
- NPC waves and shared pickups are not synchronized in 2-player mode yet.

TROUBLESHOOTING
- If the game opens but online mode says it cannot connect, make sure both of you are using the hosted HTTPS URL, not opening the HTML file directly.
- If Render is still deploying or waking up, wait until the service shows Live and refresh.
- If the room code says not found, create a new room and share the newest code.
- Both clients need an internet connection because Three.js is also loaded from a CDN.

For accounts or hosting setup that requires an adult account holder, ask a parent or guardian to help with that step. Do not share account passwords or private login details.
