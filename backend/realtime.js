const { createServer } = require('node:http');
const { Server } = require('socket.io');
const { findUserById, getDb } = require('../database/database');
const { replan } = require('../database/planning');

function attach(app, session) {
  const server = createServer(app);
  const io = new Server(server, {
    allowRequest: (req, next) => {
      const origin = req.headers.origin;
      let sameHost = !origin;
      try {
        if (origin) sameHost = new URL(origin).host === req.headers.host;
      } catch {}
      next(null, sameHost);
    },
  });
  io.engine.use(session);
  io.use((socket, next) => {
    const id = socket.request.session?.userId;
    if (!id || !findUserById(id)?.is_active) return next(new Error('Sign in required'));
    next();
  });
  // Events only invalidate cached views. Data is fetched through role-filtered
  // APIs so events never carry private quantities, names or session IDs.
  app.locals.notify = (topic) => {
    for (const socket of io.sockets.sockets.values()) {
      const req = socket.request;
      req.session.reload((err) => {
        if (err || !req.session.userId || !findUserById(req.session.userId)?.is_active)
          return socket.disconnect(true);
        if (topic !== 'session') socket.emit('change', topic);
      });
    }
  };
  const timer = setInterval(() => {
    try {
      const db = getDb();
      const changes = () => db.prepare('SELECT total_changes() n').get().n;
      const start = changes();
      db.transaction(() => replan(db))();
      if (changes() > start) app.locals.notify('plan');
    } catch (err) {
      console.error('Timed replanning failed', err.message);
    }
  }, 60000);
  timer.unref();
  server.once('close', () => {
    clearInterval(timer);
    delete app.locals.notify;
  });
  return { io, server };
}
module.exports = attach;
