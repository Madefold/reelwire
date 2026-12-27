// Only installed by the Android host, before the bundled editor starts.
(() => {
  if (window !== top || !window.StudioPort) return;
  let busy = false;
  function send(data) {
    return new Promise((resolve, reject) => {
      StudioPort.onmessage = ({ data }) => data === 'ok' ? resolve() : reject(new Error(data));
      StudioPort.postMessage(data);
    });
  }
  window.saveStudioFile = async (file, name) => {
    if (busy) throw new Error('Finish saving the previous file first.');
    busy = true;
    try {
      await send(JSON.stringify({ name, size: file.size, type: file.type.split(';')[0] }));
      // Backpressure keeps a long film out of the Java and JS heaps.
      const chunk = 256 * 1024;
      for (let i = 0; i < file.size; i += chunk) {
        await send(await file.slice(i, i + chunk).arrayBuffer());
      }
      await send('finish');
    } catch (error) {
      StudioPort.postMessage('abort');
      throw error;
    } finally {
      busy = false;
    }
  };
})();
