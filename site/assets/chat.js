/* Chat with our team, through MagpieReply. The chat itself loads the first time someone presses the button, or right away
   for someone who has chatted here before, so a visitor who never asks gets no cookies and no extra download. */
(function () {
  var BASE = 'https://app.magpiereply.com', TOKEN = '3X8MHwoZSLXHe6Vq6jBGYmZz', COLOR = '#2e2926', EMAIL = 'meet@morningtelos.com';
  if (window.top !== window || document.getElementById('support-chat')) return;
  var button = document.createElement('button'), loading = false;
  button.id = 'support-chat';
  button.type = 'button';
  button.setAttribute('aria-label', 'Chat with us');
  button.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:900;width:64px;height:64px;padding:0;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.16);background:' + COLOR;
  button.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 3C6.5 3 2 6.9 2 11.7c0 2.7 1.4 5.1 3.7 6.7-.1 1-.6 2.2-1.5 3.1 1.9-.1 3.6-.8 4.9-1.7.9.2 1.9.4 2.9.4 5.5 0 10-3.8 10-8.5S17.5 3 12 3z"/></svg>';
  function load(open) {
    if (loading) return;
    loading = true;
    button.setAttribute('aria-busy', 'true');
    window.chatwootSettings = { position: 'right', type: 'standard', locale: (document.documentElement.lang || 'en').slice(0, 2) };
    addEventListener('chatwoot:ready', function () {
      button.remove();
      if (open) window.$chatwoot.toggle('open');
    }, { once: true });
    var s = document.createElement('script');
    s.src = BASE + '/packs/js/sdk.js';
    s.async = true;
    s.onload = function () { window.chatwootSDK.run({ websiteToken: TOKEN, baseUrl: BASE }); };
    s.onerror = function () {
      loading = false;
      button.removeAttribute('aria-busy');
      if (open) location.href = 'mailto:' + EMAIL;
    };
    document.head.appendChild(s);
  }
  button.addEventListener('click', function () { load(true); });
  function start() {
    document.body.appendChild(button);
    if (/(?:^|; )cw_conversation=/.test(document.cookie)) load(false);
  }
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
