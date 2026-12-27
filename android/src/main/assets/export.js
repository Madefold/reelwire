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

// Only a boolean crosses this separate channel. No project names or media.
// Batch DOM changes and avoid per-frame work while rendering video.
(() => {
  if (window !== top || !window.StudioBrowse) return;
  window.StudioBrowse.postMessage("edit");
  let shown = false;
  let scheduled = false;
  const update = () => {
    scheduled = false;
    const next = !!document.querySelector(".welcome, .projects") &&
      !document.querySelector('input:focus, textarea:focus, [contenteditable=true]:focus, .export, video:not([paused])[autoplay]');
    if (next !== shown) {
      shown = next;
      window.StudioBrowse.postMessage(next ? 'browse' : 'edit');
    }
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(update);
    }
  };
  new MutationObserver(schedule).observe(document, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded']
  });
  document.addEventListener('focusin', schedule);
  document.addEventListener('focusout', schedule);
  schedule();
})();
