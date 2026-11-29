// TCGBinder — Servidor de desarrollo local
const http = require('http');
const handler = require('./api/index.js');

const PORT = process.env.PORT || 3000;
const server = http.createServer(handler);

server.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`TCGBinder Server corriendo en http://localhost:${PORT}`);
  console.log(`======================================================\n`);
});
