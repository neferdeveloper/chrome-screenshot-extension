let receive;
window.chrome = { runtime: {
  onMessage: { addListener: listener => { receive = listener; } },
  sendMessage: async message => {
    if (message.action === 'captureViewport') {
      document.getElementById('captureState').textContent = `Kare ${message.captureIndex + 1} hazır · scroll ${message.scrollY}px`;
      document.body.dataset.captureIndex = message.captureIndex;
    }
  }
} };
document.getElementById('start').addEventListener('click', () => receive({ action: 'startScroll' }));
document.getElementById('next').addEventListener('click', () => receive({ action: 'scrollNext' }));
document.getElementById('restore').addEventListener('click', () => receive({ action: 'restoreScroll' }));
