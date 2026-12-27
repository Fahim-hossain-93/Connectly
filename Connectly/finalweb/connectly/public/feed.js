const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#4B3BFF', '#E5484D', '#12A594', '#F76B15', '#8E4EC6', '#0090FF'];
const avatar = (name, id, cls = '', img = '') =>
  img ? `<span class="avatar has-img ${cls}" role="img" aria-label="${esc(name)}" style="background-color:${COLORS[id % 6]};background-image:url('${esc(img)}')">${esc((name || '?').trim()[0].toUpperCase())}</span>`
      : `<span class="avatar ${cls}" style="background:${COLORS[id % 6]}">${esc((name || '?').trim()[0].toUpperCase())}</span>`;
const tag = () => '';
const toDate = s => new Date(s.replace(' ', 'T') + 'Z');                       // DB time is UTC
const clock = s => toDate(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function ago(s) {
  const m = Math.floor((Date.now() - toDate(s)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  if (m < 1440) return Math.floor(m / 60) + ' h ago';
  return toDate(s).toLocaleDateString();
}
const HEART = '<svg class="ic" viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>';
const TRASH = '<svg class="ic" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/></svg>';
const SHARE = '<svg class="ic" viewBox="0 0 24 24"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13"/></svg>';
const CHAT = '<svg class="ic" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

const ico = d => `<svg class="ic" viewBox="0 0 24 24">${d}</svg>`;
const BRIEFCASE = ico('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>');
const CAP = ico('<path d="M22 9L12 4 2 9l10 5 10-5zM6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/>');
const HOME = ico('<path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/>');
const PIN = ico('<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>');
const CAL = ico('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>');
const RELATIONSHIPS = ['Single', 'In a relationship', 'Engaged', 'Married', "It's complicated"];

const state = { me: null, friends: [], friendCount: -1, peer: null, lastId: 0, chatTimer: null,
                groups: new Map(), story: null, storyTimer: null, storyBg: 0,
                view: 'home', prev: 'home', profileId: null, profile: null };

// clickable avatar + name that opens a profile (the links use #profile-ID, see "profile" section)
const plink = (u, small = '', id = u.id) =>
  `<a class="plink" href="#profile-${id}">${avatar(u.name, id, '', u.avatar)}<span class="meta"><b>${esc(u.name)}</b>${small ? `<small>${small}</small>` : ''}</span></a>`;

async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 401) { location.href = '/'; return null; }
  return res.json();
}

/* ================= start ================= */
async function init() {
  state.me = await api('/api/me');
  if (!state.me) return;
  paintMe();
  try { if (localStorage.getItem('hideDemo')) $('#demoBanner').classList.add('hidden'); } catch (e) {}
  await Promise.all([loadFriends(), loadRequests()]);
  loadPosts();
  loadStories();
  loadFollowSuggestions();
  route();                                           // open a profile if the address has #profile-ID
  setInterval(() => { loadFriends(); loadRequests(); }, 5000);
}
function paintMe() {
  const m = state.me, a = avatar(m.name, m.id, '', m.avatar);
  $('#meAvatar').innerHTML = a;
  $('#composeAvatar').innerHTML = `<a class="plink" href="#profile-${m.id}" aria-label="Your profile">${a}</a>`;
  $('#meName').textContent = m.name;
  $('#meLink').href = '#profile-' + m.id;
}
$('#hideDemo').onclick = () => {
  $('#demoBanner').classList.add('hidden');
  try { localStorage.setItem('hideDemo', '1'); } catch (e) {}
};

/* ================= tabs ================= */
function setView(v) {
  state.view = v;
  if (v !== 'profile') document.title = 'connectly';
  if (v !== 'profile' &&/^#profile-/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
  $('#profileView').classList.toggle('hidden', v !== 'profile');
  $('#homeView').classList.toggle('hidden', v !== 'home');
  $('#friendsView').classList.toggle('hidden', v !== 'friends');
  $('#msgView').classList.toggle('hidden', v !== 'messages');
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === v));
  if (v !== 'messages') stopChat();
  if (v === 'friends') { loadRequests(); loadSuggestions(); }
}
document.querySelectorAll('.tab').forEach(t => t.onclick = () => setView(t.dataset.view));

/* ================= posts ================= */
const mediaHtml = (image, video, name) =>
  (video ? `<video class="post-video" src="${esc(String(video).split('|')[0])}#t=0.1" controls preload="metadata" playsinline onerror="this.outerHTML='<div class=&quot;video-fail&quot;>Video failed to load: '+this.getAttribute('src').split('#')[0]+' (open this address directly in your browser to test it)</div>'"></video>` : '') +
  (image ? `<img class="post-photo" src="${esc(image)}" alt="Photo posted by ${esc(name)}" loading="lazy" onerror="this.style.display='none'">` : '');

function postCard(p) {
  const shared = p.shared_from && p.o_name;
  const follow = p.rel === 'suggested' || p.rel === 'following'
    ? `<button class="btn small follow-btn ${p.rel === 'following' ? 'ghost' : ''}" data-follow="${p.user_id}">${p.rel === 'following' ? 'Following' : 'Follow'}</button>` : '';
  return `
    <article class="card ${p.rel === 'suggested' ? 'suggested' : ''}" data-id="${p.id}">
      ${p.rel === 'suggested' ? '<div class="sug-label">Suggested for you</div>' : ''}
      <div class="post-head"><a class="plink" href="#profile-${p.user_id}">${avatar(p.name, p.user_id, '', p.avatar)}</a>
        <div><b><a class="nm" href="#profile-${p.user_id}">${esc(p.name)}</a></b><small>${shared ? 'shared a post · ' : ''}${ago(p.created_at)}</small></div>
        ${follow}
        ${p.user_id === state.me.id ? `<button class="del" aria-label="Delete post" title="Delete post">${TRASH}</button>` : ''}</div>
      ${p.content ? `<div class="post-body">${esc(p.content)}</div>` : ''}
      ${shared ? `<div class="shared">
        <div class="post-head"><a class="plink" href="#profile-${p.o_user_id}">${avatar(p.o_name, p.o_user_id, 'sm', p.o_avatar)}</a>
          <div><b><a class="nm" href="#profile-${p.o_user_id}">${esc(p.o_name)}</a></b><small>${ago(p.o_created_at)}</small></div></div>
        ${p.o_content ? `<div class="post-body">${esc(p.o_content)}</div>` : ''}
        ${mediaHtml(p.o_image, p.o_video, p.o_name)}</div>` : mediaHtml(p.image, p.video, p.name)}
      <div class="actions">
        <button class="like ${p.liked ? 'liked' : ''}">${HEART}<span>${p.likes}</span></button>
        <button class="toggle-comments">${CHAT}<span>${p.comment_count}</span></button>
        <button class="share" title="Share to your feed">${SHARE}<span>${p.shares}</span></button>
      </div>
      <div class="comments hidden"></div>
    </article>`;
}
async function loadPosts() {
  const [posts, sug] = await Promise.all([api('/api/posts'), api('/api/suggested-posts')]);
  if (!posts) return;
  const suggested = Array.isArray(sug) ? sug : [];
  const cards = posts.map(postCard), extra = suggested.slice(0, 2).map(postCard);
  cards.splice(Math.min(2, cards.length), 0, ...extra);          // suggested posts appear after the first two
  setCards($('#feed'), cards.length ? cards.join('')
    : '<div class="card empty">Nothing here yet. Write a post or add some friends.</div>');
}
// keep videos alive across re-renders: remember playback, then put the same <video> back
function setCards(box, html) {
  const kept = {};
  box.querySelectorAll('.card[data-id] video.post-video').forEach(v => {
    kept[v.closest('.card[data-id]').dataset.id] = { v, playing: !v.paused };
  });
  box.innerHTML = html;
  box.querySelectorAll('.card[data-id] video.post-video').forEach(nv => {
    const k = kept[nv.closest('.card[data-id]').dataset.id];
    if (!k || k.v.getAttribute('src') !== nv.getAttribute('src')) return;
    nv.replaceWith(k.v);
    if (k.playing) k.v.play().catch(() => {});
  });
}
// only one video plays at a time
document.addEventListener('play', e => {
  if (e.target.tagName !== 'VIDEO') return;
  document.querySelectorAll('video').forEach(v => { if (v !== e.target) v.pause(); });
}, true);
// pause a video when it scrolls out of view
const videoWatcher = new IntersectionObserver(es => es.forEach(en => { if (!en.isIntersecting) en.target.pause(); }), { threshold: 0.25 });
new MutationObserver(() => document.querySelectorAll('video.post-video:not([data-w])').forEach(v => { v.dataset.w = 1; videoWatcher.observe(v); }))
  .observe(document.body, { childList: true, subtree: true });
async function loadFollowSuggestions() {
  const list = await api('/api/follow-suggestions');
  if (!Array.isArray(list)) return;
  $('#followList').innerHTML = list.length ? list.map(u => `
    <div class="row">${plink(u, `${u.followers} follower${u.followers === 1 ? '' : 's'}`)}
      <button class="btn small" data-follow="${u.id}">Follow</button></div>`).join('')
    : '<div class="empty">You follow everyone here.</div>';
}
document.addEventListener('click', async e => {                  // follow / unfollow (feed cards + sidebar)
  const b = e.target.closest('[data-follow]');
  if (!b) return;
  b.disabled = true;
  const r = await api(`/api/follow/${b.dataset.follow}`, 'POST');
  if (r && r.error) alert(r.error);
  loadPosts(); loadFollowSuggestions(); refreshProfile();
});
let photoData = null;                                   // resized JPEG data URL of the chosen photo
function clearPhoto() {
  photoData = null; $('#photoFile').value = '';
  $('#photoPreview').classList.add('hidden');
}
function resizeImage(file, max = 1280) {                // shrink big phone photos before upload
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a readable image.')); };
    img.src = url;
  });
}
$('#photoBtn').onclick = () => $('#photoFile').click();
$('#photoFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    photoData = await resizeImage(f);
    $('#photoImg').src = photoData;
    $('#photoPreview').classList.remove('hidden');
  } catch (err) { clearPhoto(); alert(err.message); }
};
$('#photoRemove').onclick = clearPhoto;
$('#postBtn').onclick = async () => {
  const r = await api('/api/posts', 'POST', { content: $('#newPost').value, image: photoData });
  if (r && r.error) return alert(r.error);
  $('#newPost').value = '';
  clearPhoto();
  loadPosts();
};
const reloadPosts = () => { loadPosts(); refreshProfile(); };
async function onPostClick(e) {
  const card = e.target.closest('.card[data-id]');
  if (!card) return;
  const id = card.dataset.id;
  if (e.target.closest('.del')) {
    if (!confirm('Delete this post' + (card.querySelector('.post-photo') ? ' and its photo' : '') + '? This cannot be undone.')) return;
    const r = await api(`/api/posts/${id}`, 'DELETE');
    if (r && r.error) alert(r.error);
    return reloadPosts();
  }
  if (e.target.closest('.like')) {                       // update in place so videos keep playing
    const btn = e.target.closest('.like'), n = $('span', btn);
    await api(`/api/posts/${id}/like`, 'POST');
    const on = btn.classList.toggle('liked');
    n.textContent = Number(n.textContent) + (on ? 1 : -1);
  }
  if (e.target.closest('.share')) {
    const note = prompt('Add a comment to your share (optional):', '');
    if (note === null) return;
    const r = await api(`/api/posts/${id}/share`, 'POST', { content: note });
    if (r && r.error) return alert(r.error);
    reloadPosts();
  }
  if (e.target.closest('.toggle-comments')) {
    const box = $('.comments', card);
    box.classList.toggle('hidden');
    if (!box.classList.contains('hidden')) renderComments(id, box);
  }
}
$('#feed').addEventListener('click', onPostClick);
$('#profilePosts').addEventListener('click', onPostClick);
async function renderComments(id, box) {
  const list = await api(`/api/posts/${id}/comments`);
  box.innerHTML = list.map(c => `
    <div class="comment"><a class="plink" href="#profile-${c.user_id}">${avatar(c.name, c.user_id, 'sm', c.avatar)}</a><div><b><a class="nm" href="#profile-${c.user_id}">${esc(c.name)}</a></b><br>${esc(c.content)}</div></div>`).join('') +
    `<form class="comment-form"><input placeholder="Write a comment…" required><button class="btn small">Send</button></form>`;
  $('form', box).onsubmit = async ev => {
    ev.preventDefault();
    await api(`/api/posts/${id}/comments`, 'POST', { content: $('input', ev.target).value });
    renderComments(id, box);
    const cnt = $('.toggle-comments span', box.closest('.card'));
    cnt.textContent = Number(cnt.textContent) + 1;
  };
}

/* ================= stories ================= */
async function loadStories() {
  const list = await api('/api/stories');
  if (!list) return;
  const g = new Map();
  list.forEach(s => { if (!g.has(s.user_id)) g.set(s.user_id, []); g.get(s.user_id).push(s); });
  state.groups = g;
  const order = [...g.keys()].sort((a, b) => (a === state.me.id ? -1 : b === state.me.id ? 1 : 0));
  $('#stories').innerHTML =
    `<button class="story-card add" id="addStory"><span class="plus">+</span><b>Add story</b></button>` +
    order.map(uid => {
      const items = g.get(uid), last = items[items.length - 1];
      return `<button class="story-card bg${last.bg}" data-story="${uid}">
        <span class="ring">${avatar(last.name, uid, 'sm', last.avatar)}</span>
        <span class="preview">${esc(last.content)}</span>
        <b>${uid === state.me.id ? 'Your story' : esc(last.name.split(' ')[0])}</b></button>`;
    }).join('');
}
$('#stories').addEventListener('click', e => {
  if (e.target.closest('#addStory')) return openStoryModal();
  const c = e.target.closest('[data-story]');
  if (c) openStory(Number(c.dataset.story));
});

// --- viewer ---
function openStory(uid) {
  const items = state.groups.get(uid);
  if (!items) return;
  state.story = { items, i: 0 };
  $('#storyView').classList.remove('hidden');
  showStory();
}
function showStory() {
  clearTimeout(state.storyTimer);
  const { items, i } = state.story, s = items[i];
  $('#svCard').className = 'sv-card bg' + s.bg;
  $('#svAvatar').innerHTML = avatar(s.name, s.user_id, 'sm', s.avatar);
  $('#svName').textContent = s.name;
  $('#svTime').textContent = ago(s.created_at);
  $('#svText').textContent = s.content;
  $('#svBars').innerHTML = items.map((_, k) =>
    `<i class="${k < i ? 'done' : k === i ? 'active' : ''}"><u></u></i>`).join('');
  state.storyTimer = setTimeout(nextStory, 5000);
}
function nextStory() {
  if (state.story.i < state.story.items.length - 1) { state.story.i++; showStory(); } else closeStory();
}
function prevStory() { if (state.story.i > 0) state.story.i--; showStory(); }
function closeStory() { clearTimeout(state.storyTimer); $('#storyView').classList.add('hidden'); state.story = null; }
$('#svNext').onclick = nextStory;
$('#svPrev').onclick = prevStory;
$('#svClose').onclick = closeStory;
$('#storyView').addEventListener('click', e => { if (e.target.id === 'storyView') closeStory(); });

// --- create ---
function openStoryModal() {
  $('#spText').value = '';
  setStoryBg(0);
  $('#storyModal').classList.remove('hidden');
  $('#spText').focus();
}
function setStoryBg(n) {
  state.storyBg = n;
  $('#spPreview').className = 'story-preview bg' + n;
  document.querySelectorAll('#swatches button').forEach(b => b.classList.toggle('on', Number(b.dataset.bg) === n));
}
$('#swatches').innerHTML = [0, 1, 2, 3, 4, 5].map(n =>
  `<button type="button" class="bg${n}" data-bg="${n}" aria-label="Background ${n + 1}"></button>`).join('');
$('#swatches').addEventListener('click', e => { const b = e.target.closest('[data-bg]'); if (b) setStoryBg(Number(b.dataset.bg)); });
$('#spCancel').onclick = () => $('#storyModal').classList.add('hidden');
$('#storyForm').onsubmit = async e => {
  e.preventDefault();
  const r = await api('/api/stories', 'POST', { content: $('#spText').value, bg: state.storyBg });
  if (r && r.error) return alert(r.error);
  $('#storyModal').classList.add('hidden');
  loadStories();
};
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (state.story) closeStory(); $('#storyModal').classList.add('hidden'); $('#editModal').classList.add('hidden'); }
  if (state.story && e.key === 'ArrowRight') nextStory();
  if (state.story && e.key === 'ArrowLeft') prevStory();
});

/* ================= friends ================= */
async function loadFriends() {
  const users = await api('/api/users');
  if (!users) return;
  state.friends = users;
  $('#peopleList').innerHTML = users.length ? users.map(u => `
    <div class="row">${plink(u, 'View profile')}
      <button class="icon-btn" data-chat="${u.id}" aria-label="Message ${esc(u.name)}" title="Message">${CHAT}</button></div>`).join('')
    : '<div class="empty">No friends yet. Open the Friends tab to add some.</div>';

  $('#friendList').innerHTML = users.length ? users.map(u => `
    <div class="row">${plink(u)}
      <button class="btn small" data-chat="${u.id}">Message</button></div>`).join('')
    : '<div class="empty">You have no friends yet.</div>';

  $('#convoList').innerHTML = users.length ? users.map(u => `
    <button class="person ${state.peer && state.peer.id === u.id ? 'active' : ''}" data-chat="${u.id}">${avatar(u.name, u.id, '', u.avatar)}
      <span class="meta"><b>${esc(u.name)}${tag(u.is_demo)}</b><small>${u.last_message ? esc(u.last_message) : 'No messages yet'}</small></span>
      ${u.unread ? `<span class="badge">${u.unread}</span>` : ''}</button>`).join('')
    : '<div class="empty">Add friends to start chatting.</div>';

  const unread = users.reduce((n, u) => n + u.unread, 0);
  $('#navBadge').textContent = unread;
  $('#navBadge').classList.toggle('hidden', !unread);

  if (state.friendCount !== -1 && users.length !== state.friendCount) {   // a request was accepted
    loadPosts(); loadStories(); loadSuggestions(); refreshProfile();
  }
  state.friendCount = users.length;
}

async function loadRequests() {
  const reqs = await api('/api/requests');
  if (!reqs) return;
  $('#reqList').innerHTML = reqs.length ? reqs.map(r => `
    <div class="row">${plink(r, 'wants to be your friend', r.user_id)}
      <span class="btns">
        <button class="btn small" data-accept="${r.id}">Confirm</button>
        <button class="btn small ghost" data-decline="${r.id}">Delete</button></span></div>`).join('')
    : '<div class="empty">No pending requests.</div>';
  $('#reqBadge').textContent = reqs.length;
  $('#reqBadge').classList.toggle('hidden', !reqs.length);
}

async function loadSuggestions() {
  const list = await api('/api/suggestions');
  if (!list) return;
  $('#sugList').innerHTML = list.length ? list.map(u => `
    <div class="row">${plink(u)}
      ${u.requested
        ? '<button class="btn small ghost" disabled>Requested</button>'
        : `<button class="btn small" data-add="${u.id}">Add friend</button>`}</div>`).join('')
    : '<div class="empty">No one new to add right now.</div>';
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-chat],[data-accept],[data-decline],[data-add]');
  if (!t) return;
  if (t.dataset.chat) return openChat(Number(t.dataset.chat));
  if (t.dataset.add) {
    const r = await api(`/api/friends/request/${t.dataset.add}`, 'POST');
    if (r && r.error) alert(r.error);
    loadSuggestions(); return refreshProfile();
  }
  await api(`/api/friends/${t.dataset.accept || t.dataset.decline}/${t.dataset.accept ? 'accept' : 'decline'}`, 'POST');
  loadRequests(); loadFriends(); loadSuggestions(); loadPosts(); loadStories(); refreshProfile();
});

/* ================= chat ================= */
function stopChat() { clearInterval(state.chatTimer); state.chatTimer = null; }

function openChat(id) {
  const user = state.friends.find(u => u.id === id);
  if (!user) return;
  setView('messages');
  state.peer = user; state.lastId = 0;
  $('#peerAvatar').innerHTML = `<a class="plink" href="#profile-${user.id}">${avatar(user.name, user.id, '', user.avatar)}</a>`;
  $('#peerName').innerHTML = `<a class="nm" href="#profile-${user.id}">${esc(user.name)}</a>`;
  $('#thread').innerHTML = '';
  $('#msgForm').classList.remove('hidden');
  $('#msgGrid').classList.add('chat-open');
  $('#msgInput').focus();
  fetchMessages(true);
  stopChat();
  state.chatTimer = setInterval(() => fetchMessages(false), 2500);
}

async function fetchMessages(first) {
  const peer = state.peer;
  if (!peer) return;
  const list = await api(`/api/messages/${peer.id}?after=${state.lastId}`);
  if (!Array.isArray(list) || peer !== state.peer) return;
  const box = $('#thread');
  if (first && !list.length) box.innerHTML = '<div class="thread-empty">Say hello to ' + esc(peer.name) + '.</div>';
  if (!list.length) return;
  if (box.querySelector('.thread-empty')) box.innerHTML = '';
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  list.forEach(m => {
    const d = document.createElement('div');
    d.className = 'bubble' + (m.from_id === state.me.id ? ' mine' : '');
    d.innerHTML = `${esc(m.content)}<small>${clock(m.created_at)}</small>`;
    box.appendChild(d);
    state.lastId = m.id;
  });
  if (first || nearBottom) box.scrollTop = box.scrollHeight;
  loadFriends();
}

$('#msgForm').onsubmit = async e => {
  e.preventDefault();
  const input = $('#msgInput'), content = input.value.trim();
  if (!content || !state.peer) return;
  input.value = '';
  await api(`/api/messages/${state.peer.id}`, 'POST', { content });
  await fetchMessages(false);
  $('#thread').scrollTop = $('#thread').scrollHeight;
};
$('#backBtn').onclick = () => { $('#msgGrid').classList.remove('chat-open'); state.peer = null; stopChat(); loadFriends(); };
$('#logout').onclick = async () => { await api('/api/logout', 'POST'); location.href = '/'; };

/* ================= profiles ================= */
// Any link to "#profile-ID" opens that person's profile (header name, friends, posts, comments, suggestions...)
function route() {
  const m = /^#profile-(\d+)$/.exec(location.hash);
  if (m) return showProfile(Number(m[1]));
  if (state.view !== 'profile') return;
  const v = state.prev || 'home';                    // browser Back: return to where we came from
  if (v === 'messages' && state.peer) openChat(state.peer.id); else setView(v);
}
window.addEventListener('hashchange', route);

async function showProfile(id, quiet) {
  if (!quiet) {
    if (state.view !== 'profile') state.prev = state.view;
    setView('profile');
    window.scrollTo(0, 0);
    $('#profileHead').innerHTML = '<div class="empty">Loading profile…</div>';
    $('#profileSide').innerHTML = ''; $('#profilePosts').innerHTML = '';
  }
  state.profileId = id;
  const p = await api(`/api/users/${id}/profile`);
  if (!p || state.profileId !== id || state.view !== 'profile') return;
  if (p.error) { $('#profileHead').innerHTML = `<div class="empty">${esc(p.error)}</div>`; return; }
  state.profile = p;
  renderProfile(p);
}
function refreshProfile() { if (state.view === 'profile' && state.profileId) showProfile(state.profileId, true); }

function profileActions(p) {
  if (p.rel === 'me') return '<button class="btn" data-editprofile>Edit profile</button>';
  const follow = `<button class="btn ghost" data-follow="${p.id}">${p.following ? 'Following' : 'Follow'}</button>`;
  const main = {
    friend: `<button class="btn ghost" data-chat="${p.id}">Message</button><button class="btn ghost" data-unfriend="${p.id}">Unfriend</button>`,
    sent: '<button class="btn ghost" disabled>Request sent</button>',
    received: `<button class="btn" data-accept="${p.request_id}">Confirm</button><button class="btn ghost" data-decline="${p.request_id}">Delete request</button>`,
    none: `<button class="btn" data-add="${p.id}">Add friend</button>`
  }[p.rel];
  return main + follow;
}

function renderProfile(p) {
  const me = p.rel === 'me', first = esc(p.name.split(' ')[0]);
  document.title = p.name + ' · connectly';
  $('#profileHead').innerHTML = `
    <div class="cover bg${p.cover == null ? p.id % 6 : p.cover}"></div>
    <div class="ph-body">
      ${avatar(p.name, p.id, 'xl', p.avatar)}
      <div class="ph-info">
        <h2>${esc(p.name)}</h2>
        ${p.bio ? `<div class="ph-bio">${esc(p.bio)}</div>`
          : me ? '<div class="ph-bio muted">You have not written a bio yet.</div>' : ''}
        <div class="ph-stats">
          <span><b>${p.post_count}</b> posts</span><span><b>${p.friend_count}</b> friends</span>
          <span><b>${p.followers}</b> followers</span><span><b>${p.following_count}</b> following</span></div>
        ${!me && p.mutual ? `<div class="muted small mutual">${p.mutual} mutual friend${p.mutual === 1 ? '' : 's'}</div>` : ''}
      </div>
      <div class="ph-actions">${profileActions(p)}</div>
    </div>`;

  const joined = new Date(p.created_at.replace(' ', 'T') + 'Z').toLocaleDateString([], { month: 'long', year: 'numeric' });
  const rows = [[p.work, 'Works at', BRIEFCASE], [p.education, 'Studied at', CAP], [p.lives_in, 'Lives in', HOME],
    [p.hometown, 'From', PIN], [p.relationship, '', HEART], [joined, 'Joined', CAL]].filter(r => r[0]);
  const about = rows.map(([v, label, icon]) =>
    `<div class="about-row">${icon}<span>${label ? label + ' ' : ''}<b>${esc(v)}</b></span></div>`).join('');
  const friends = p.can_see && p.friends.length ? `
    <div class="card"><h3>Friends · ${p.friend_count}</h3>
      <div class="fgrid">${p.friends.map(f => `<a class="fitem" href="#profile-${f.id}">${avatar(f.name, f.id, 'lg', f.avatar)}
        <span>${esc(f.name.split(' ')[0])}</span></a>`).join('')}</div></div>` : '';
  $('#profileSide').innerHTML = `
    <div class="card"><h3>About</h3>${about}
      ${me && rows.length <= 1 ? '<div class="muted small about-hint">Add your work, school and where you live so friends can find you.</div>' : ''}
      ${me ? '<button class="btn ghost block" data-editprofile style="margin-top:10px">Edit details</button>' : ''}</div>
    ${friends}`;

  const posts = p.posts.map(postCard);
  setCards($('#profilePosts'), !p.can_see
    ? `<div class="card empty">Only friends can see ${first}'s posts. Add ${first} as a friend or follow them to see more.</div>`
    : posts.length ? posts.join('') : `<div class="card empty">${me ? 'You have not posted anything yet.' : first + ' has not posted anything yet.'}</div>`);
}

document.addEventListener('click', async e => {            // unfriend / edit profile buttons
  const b = e.target.closest('[data-unfriend],[data-editprofile]');
  if (!b) return;
  if (b.dataset.editprofile !== undefined) return openEdit();
  if (!confirm(`Remove ${state.profile.name} from your friends?`)) return;
  const r = await api(`/api/friends/unfriend/${b.dataset.unfriend}`, 'POST');
  if (r && r.error) return alert(r.error);
  await loadFriends();
  loadPosts(); loadStories(); loadSuggestions(); refreshProfile();
});

// --- edit your own profile ---
const edit = { avatar: undefined, cover: 0 };               // avatar: undefined = unchanged, null = remove, string = new photo
$('#epRel').insertAdjacentHTML('beforeend', RELATIONSHIPS.map(r => `<option>${esc(r)}</option>`).join(''));
$('#epCover').innerHTML = [0, 1, 2, 3, 4, 5].map(n =>
  `<button type="button" class="bg${n}" data-cover="${n}" aria-label="Cover colour ${n + 1}"></button>`).join('');
function setCover(n) {
  edit.cover = n;
  document.querySelectorAll('#epCover button').forEach(b => b.classList.toggle('on', Number(b.dataset.cover) === n));
}
function paintEditAvatar() {
  const p = state.profile, img = edit.avatar === undefined ? p.avatar : edit.avatar;
  $('#epAvatar').innerHTML = avatar($('#epName').value || p.name, p.id, 'lg', img || '');
  $('#epPhotoRemove').classList.toggle('hidden', !img);
}
function openEdit() {
  const p = state.profile;
  edit.avatar = undefined; $('#epErr').textContent = '';
  $('#epName').value = p.name; $('#epBio').value = p.bio || '';
  $('#epWork').value = p.work || ''; $('#epEducation').value = p.education || '';
  $('#epLives').value = p.lives_in || ''; $('#epHometown').value = p.hometown || '';
  $('#epRel').value = p.relationship || '';
  setCover(p.cover == null ? p.id % 6 : p.cover);
  paintEditAvatar();
  $('#editModal').classList.remove('hidden');
  $('#epBio').focus();
}
$('#epCover').addEventListener('click', e => { const b = e.target.closest('[data-cover]'); if (b) setCover(Number(b.dataset.cover)); });
$('#epPhotoBtn').onclick = () => $('#epFile').click();
$('#epFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  try { edit.avatar = await resizeImage(f, 600); paintEditAvatar(); } catch (err) { $('#epErr').textContent = err.message; }
  e.target.value = '';
};
$('#epPhotoRemove').onclick = () => { edit.avatar = null; paintEditAvatar(); };
$('#epCancel').onclick = () => $('#editModal').classList.add('hidden');
$('#editForm').onsubmit = async e => {
  e.preventDefault();
  const body = { name: $('#epName').value, bio: $('#epBio').value, work: $('#epWork').value, education: $('#epEducation').value,
    lives_in: $('#epLives').value, hometown: $('#epHometown').value, relationship: $('#epRel').value, cover: edit.cover };
  if (edit.avatar !== undefined) body.avatar = edit.avatar;
  const r = await api('/api/me/profile', 'PUT', body);
  if (r && r.error) { $('#epErr').textContent = r.error; return; }
  $('#editModal').classList.add('hidden');
  state.me = await api('/api/me'); paintMe();
  loadPosts(); loadStories(); loadFriends(); refreshProfile();
};

init();
