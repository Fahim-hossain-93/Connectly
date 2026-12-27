const $ = id => document.getElementById(id);

$('showReg').onclick = () => { $('loginForm').classList.add('hidden'); $('regForm').classList.remove('hidden'); };
$('showLogin').onclick = () => { $('regForm').classList.add('hidden'); $('loginForm').classList.remove('hidden'); };

async function send(url, body, errEl) {
  errEl.textContent = '';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) { errEl.textContent = data.error; return; }
  location.href = '/';           // server now shows feed.html
}

$('loginForm').onsubmit = e => {
  e.preventDefault();
  send('/api/login', { email: $('lEmail').value, password: $('lPass').value }, $('lErr'));
};
$('regForm').onsubmit = e => {
  e.preventDefault();
  send('/api/register', { name: $('rName').value, email: $('rEmail').value, password: $('rPass').value }, $('rErr'));
};

// One-click demo login (demo account created automatically by the server)
$('demoLogin').onclick = () => send('/api/login', { email: 'maya@demo.com', password: 'demo123' }, $('lErr'));
