// Windows terminates the process outright for child.kill('SIGTERM'). This
// preload is used only by the drill. Deliver the event to the actual server
// handler over the child IPC channel, without adding a production entry point.
process.once('message', message => {
  if (message !== 'SIGTERM' || !process.emit('SIGTERM')) throw new Error('missing shutdown handler');
  process.disconnect();
});
