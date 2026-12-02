// TCP gateway of the offline stack (docker-compose.offline.yml, #655).
//
// The application containers sit on a Docker network with `internal: true`:
// no route out, and Docker does not publish ports from such a network. This
// container is the only one on both networks. It forwards three fixed ports
// to three fixed containers, byte for byte, and nothing else: it is how the
// browser on the laptop reaches the stack, never a way out of it.
//
//   OFFLINE_ROUTES="3655=web:3000,3656=api:3000,9655=minio:9655"
//
// No dependency: node:24-alpine and this file are all it needs.
import net from 'node:net';

const routes = (process.env.OFFLINE_ROUTES ?? '')
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean)
  .map((entry) => {
    const [listen, target] = entry.split('=');
    const [host, port] = (target ?? '').split(':');
    if (!listen || !host || !port) throw new Error(`gateway: bad route "${entry}"`);
    return { listen: Number(listen), host, port: Number(port) };
  });

if (routes.length === 0) throw new Error('gateway: OFFLINE_ROUTES is empty');

for (const route of routes) {
  net
    .createServer((client) => {
      const upstream = net.connect(route.port, route.host);
      client.pipe(upstream).pipe(client);
      const close = () => {
        client.destroy();
        upstream.destroy();
      };
      client.on('error', close);
      upstream.on('error', close);
    })
    .listen(route.listen, '0.0.0.0', () => {
      console.log(`gateway: :${route.listen} -> ${route.host}:${route.port}`);
    });
}
