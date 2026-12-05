import { createServer } from 'node:http';
import { createAdminMiddleware } from './localAdminAuth';

const port = Number(process.env.FRAMEDOCK_ADMIN_PORT ?? 18578);
const { middleware, close } = createAdminMiddleware(process.env);
const server = createServer({ headersTimeout: 20000 }, (request, response) => {
  middleware(request, response, () => {
    response.statusCode = 404;
    response.end();
  });
});
server.once('close', close);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { server.close(); server.closeIdleConnections(); });
}
server.listen(port, '127.0.0.1', () => console.log('FrameDock admin server listening on port ' + port));
