// The running socket.io server, once server.js has started it. Services reach sockets only
// through these helpers, so authService and adminService never import socket.io themselves.
// Before start (the bot process, or a script) every helper does nothing.

const ADMINS_ROOM = "admins";

let io = null;
// True while the API hears no live chat news from the database (liveChatListener.js)
let liveDown = false;

const setSocketServer = (server) => {
  io = server;
};

const adminRoom = (adminId) => `admin:${adminId}`;
const sessionRoom = (sessionId) => `session:${sessionId}`;

// Every dashboard that is signed in gets the live chat events
const emitToAdmins = (event, payload) => {
  io?.to(ADMINS_ROOM).emit(event, payload);
};

// The socket itself still works then, so without this the dashboard would keep saying "Live".
const markLiveDown = () => {
  if (!liveDown) {
    liveDown = true;
    emitToAdmins("live:down", {});
  }
};

// Back again: resync makes every dashboard load what it missed
const markLiveUp = () => {
  liveDown = false;
  emitToAdmins("resync", {});
};

const isLiveDown = () => liveDown;

// Logout: only the dashboards opened with that one login session
const disconnectSession = (sessionId) => {
  io?.in(sessionRoom(sessionId)).disconnectSockets(true);
};

// Revoke: every dashboard of that admin, on every device
const disconnectAdmin = (adminId) => {
  io?.in(adminRoom(adminId)).disconnectSockets(true);
};

export {
  ADMINS_ROOM,
  adminRoom,
  sessionRoom,
  setSocketServer,
  emitToAdmins,
  markLiveDown,
  markLiveUp,
  isLiveDown,
  disconnectSession,
  disconnectAdmin,
};
