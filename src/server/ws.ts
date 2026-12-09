import { WebSocketServer, WebSocket } from 'ws';
import { Server } from 'http';
import { verifyJwtToken } from './auth.js';

class WebSocketManager {
  private wss: WebSocketServer | null = null;
  private clients: Set<WebSocket> = new Set();

  /**
   * Initializes the WebSocket Server attached to the main Express HTTP server.
   */
  initialize(server: Server) {
    this.wss = new WebSocketServer({ noServer: true });

    // Handle standard Express upgrade requests manually
    server.on('upgrade', (request, socket, head) => {
      const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      if (pathname === '/ws' || pathname === '/ws/') {
        const authHeader = request.headers['authorization'];
        const bearerToken = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const queryToken = url.searchParams.get('token') || '';
        const decoded = verifyJwtToken(bearerToken || queryToken);

        if (!decoded) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }

        this.wss?.handleUpgrade(request, socket, head, (ws) => {
          this.wss?.emit('connection', ws, request);
        });
      }
    });

    this.wss.on('connection', (ws: WebSocket) => {
      this.clients.add(ws);
      console.log(`🔌 Live Dashboard WebSocket client connected. Active: ${this.clients.size}`);

      // Periodic ping/pong to prevent premature channel death under container network constraints
      const pingInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'PING' }));
        }
      }, 30000);

      // Welcome message containing current environment check
      ws.send(JSON.stringify({
        type: 'CONNECTION_ESTABLISHED',
        data: { message: 'Synced with Safaricom Daraja & EMQX server.', timestamp: new Date().toISOString() }
      }));

      ws.on('message', (message) => {
        try {
          const parsed = JSON.parse(message.toString());
          if (parsed.type === 'PONG') {
            // Heartbeat response acknowledged
            return;
          }
          console.log('📬 WebSocket client sent message:', parsed);
        } catch (err) {
          // Ignore parse errors from raw packets
        }
      });

      ws.on('close', () => {
        this.clients.delete(ws);
        clearInterval(pingInterval);
        console.log(`🔌 WebSocket connection closed. Active: ${this.clients.size}`);
      });

      ws.on('error', (err) => {
        this.clients.delete(ws);
        clearInterval(pingInterval);
        console.error('❌ WebSocket Client Connection Error:', err);
      });
    });
  }

  /**
   * Broadcasts real-time events to all active dashboard operator screens
   */
  broadcast(messageObj: { type: string; data?: any }) {
    const payload = JSON.stringify(messageObj);
    let activeSent = 0;

    this.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
        activeSent++;
      }
    });

    if (activeSent > 0) {
      // Log broadcast for testing/audit purposes
      // console.log(`📢 Broadcasted [${messageObj.type}] event successfully to ${activeSent} terminals.`);
    }
  }
}

export const wsManager = new WebSocketManager();
