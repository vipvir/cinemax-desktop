import { esc, isVipActive, saveAuth, state, syncLibraryFromServer, toast, userApi } from './api.js';

const PRESET_PROVIDERS = [
  { label: '🎬 Pluto TV US (459 ch)', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/plutotv_us.m3u', limit: 600 },
  { label: '🍿 Tubi Live TV (176 ch)', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/tubi_all.m3u', limit: 300 },
  { label: '📺 Roku Live TV (259 ch)', url: 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/roku_all.m3u', limit: 400 },
  { label: '🇧🇩 BD+Sports+Hindi (Mrgify 348 ch)', url: 'https://raw.githubusercontent.com/abusaeeidx/Mrgify-BDIX-IPTV/main/playlist.m3u', limit: 500 },
  { label: '🇧🇩 Bangladesh Official (39 ch)', url: 'https://iptv-org.github.io/iptv/countries/bd.m3u', limit: 100 },
  { label: '🏏 Sports Global (532 ch)', url: 'https://iptv-org.github.io/iptv/categories/sports.m3u', limit: 600 },
  { label: '🎥 Movies Global (785 ch)', url: 'https://iptv-org.github.io/iptv/categories/movies.m3u', limit: 850 },
];

export function openAuthModal(onSuccess = null) {
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  let mode = 'login';

  const draw = () => {
    body.innerHTML = `
      <h2 style="margin:0 0 12px">${mode === 'login' ? '🔐 Sign In to CinemaX' : '✨ Create CinemaX Account'}</h2>
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button class="pill-btn ${mode === 'login' ? 'crimson' : ''}" id="tabAuthLogin">Sign In</button>
        <button class="pill-btn ${mode === 'register' ? 'crimson' : ''}" id="tabAuthReg">Register</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px">
        ${mode === 'register' ? `<input id="authName" class="field-input" placeholder="Full Name" />` : ''}
        <input id="authEmail" type="email" class="field-input" placeholder="Email Address" />
        ${mode === 'register' ? `<input id="authPhone" class="field-input" placeholder="Phone (optional)" />` : ''}
        <input id="authPass" type="password" class="field-input" placeholder="Password (min 6 chars)" />
        <button id="authSubmitBtn" class="primary-btn">${mode === 'login' ? 'Sign In' : 'Create Account'}</button>
      </div>
      <div id="authExtraBox" style="margin-top:12px"></div>
    `;
    body.querySelector('#tabAuthLogin').onclick = () => { mode = 'login'; draw(); };
    body.querySelector('#tabAuthReg').onclick = () => { mode = 'register'; draw(); };
    body.querySelector('#authSubmitBtn').onclick = () => submitAuth('');
  };

  const submitAuth = async (replaceDeviceId) => {
    const email = body.querySelector('#authEmail').value.trim();
    const password = body.querySelector('#authPass').value;
    const payload = {
      email,
      password,
      deviceId: state.deviceInfo.deviceId,
      deviceName: state.deviceInfo.deviceName,
      replaceDeviceId,
    };
    if (mode === 'register') {
      payload.name = body.querySelector('#authName').value.trim();
      payload.phone = body.querySelector('#authPhone').value.trim();
    }
    try {
      const r = await userApi(mode === 'login' ? 'auth/login' : 'auth/register', 'POST', payload);
      saveAuth(r.token, r.user);
      await syncLibraryFromServer();
      modal.classList.add('hidden');
      toast(`Welcome, ${r.user?.name || 'Viewer'}!`);
      if (onSuccess) onSuccess();
    } catch (err) {
      if (err.code === 'device_limit_reached' && err.payload?.activeDevices) {
        const box = body.querySelector('#authExtraBox');
        box.innerHTML = `
          <div class="panel-box" style="border-color:rgba(248,113,113,0.45)">
            <b>⚠ Device limit reached (${err.payload.maxDevices} max). Choose a device to replace:</b>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">
              ${err.payload.activeDevices.map((d) => `
                <button class="pill-btn sm" data-rep="${esc(d.deviceId)}">🔄 Replace ${esc(d.deviceName || d.deviceId)}</button>
              `).join('')}
            </div>
          </div>
        `;
        box.querySelectorAll('[data-rep]').forEach((b) => {
          b.onclick = () => submitAuth(b.dataset.rep);
        });
      } else {
        toast(err.message);
      }
    }
  };

  draw();
  modal.classList.remove('hidden');
}

export async function openNoticesModal() {
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  modal.classList.remove('hidden');
  body.innerHTML = `<div style="padding:20px;color:var(--muted)">⏳ Loading announcements...</div>`;
  try {
    const r = await userApi('notices', 'GET');
    const list = r.notices || [];
    body.innerHTML = `
      <h2 style="margin:0 0 14px">🔔 CinemaX Notice Board (${list.length})</h2>
      ${list.length ? list.map((n) => `
        <div class="epg-card">
          <div style="font-weight:700;color:var(--gold)">${esc(n.title)}</div>
          <div style="font-size:13px;margin-top:4px;color:#CBD5E1">${esc(n.message || n.body || '')}</div>
        </div>
      `).join('') : `<div style="color:var(--muted)">No active notices right now.</div>`}
    `;
  } catch (err) {
    body.innerHTML = `<div class="panel-box">${esc(err.message)}</div>`;
  }
}

export function openRequestModal() {
  if (!state.token) {
    toast('Sign in to submit movie or Live TV requests');
    return openAuthModal();
  }
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  body.innerHTML = `
    <h2 style="margin:0 0 12px">📩 Request Movie / Series / TV Channel</h2>
    <div style="display:flex;flex-direction:column;gap:10px">
      <input id="reqTitle" class="field-input" placeholder="Title (e.g. Pushpa 2 / T Sports)" />
      <select id="reqType" class="field-input">
        <option value="movie">Movie</option>
        <option value="tv">TV Series</option>
        <option value="live">Live TV Channel</option>
      </select>
      <textarea id="reqNote" rows="3" class="field-input" placeholder="Extra notes (year, language, quality)..."></textarea>
      <button id="reqSubmitBtn" class="primary-btn">Send Request</button>
    </div>
  `;
  body.querySelector('#reqSubmitBtn').onclick = async () => {
    const title = body.querySelector('#reqTitle').value.trim();
    if (!title) return toast('Enter a title');
    try {
      await userApi('requests/submit', 'POST', {
        title,
        mediaType: body.querySelector('#reqType').value,
        note: body.querySelector('#reqNote').value.trim(),
      });
      modal.classList.add('hidden');
      toast('✅ Request submitted to CinemaX Admin!');
    } catch (e) { toast(e.message); }
  };
  modal.classList.remove('hidden');
}

export async function renderProfileTab(host) {
  if (!state.token || !state.user) {
    host.innerHTML = `
      <div class="panel-box" style="max-width:520px;margin:30px auto;text-align:center">
        <h2>👤 CinemaX PC Account &amp; VIP</h2>
        <p style="color:var(--muted)">Sign in with the exact same CinemaX mobile account to sync VIP status, Watch Coins, Watchlist, and Watch History.</p>
        <button id="profSignInBtn" class="primary-btn">Sign In / Register</button>
      </div>
    `;
    host.querySelector('#profSignInBtn').onclick = () => openAuthModal(() => renderProfileTab(host));
    return;
  }

  host.innerHTML = `<div class="panel-box">⏳ Loading Profile, Watch Coins &amp; VIP Plans...</div>`;
  try {
    const [meRes, pkgRes, rewRes] = await Promise.all([
      userApi('user/me', 'GET'),
      userApi('packages', 'GET'),
      userApi('rewards/status', 'GET').catch(() => ({})),
    ]);
    if (meRes.user) saveAuth(state.token, meRes.user);
    const u = state.user;
    const pkgs = pkgRes.packages || [];
    const vip = isVipActive();

    host.innerHTML = `
      <div class="panel-box" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <span class="hero-tag">${vip ? '👑 VIP ACTIVE' : 'FREE TIER'} • ${esc((u.role || 'user').toUpperCase())}</span>
          <h2 style="margin:6px 0 4px">${esc(u.name || 'CinemaX User')}</h2>
          <div style="color:var(--muted);font-size:13px">${esc(u.email)} • Devices Limit: ${u.maxDevices || 2}</div>
        </div>
        <button id="btnLogout" class="pill-btn danger">Log Out</button>
      </div>

      <div class="panel-box">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
          <div>
            <h3 style="margin:0">🪙 Watch Coins: ${Number(rewRes.coins ?? u.coins ?? 0)}</h3>
            <div style="font-size:12.5px;color:var(--muted);margin-top:4px">
              Streak: ${rewRes.checkinStreak || 0} days • Today Watch Bonus: ${rewRes.watchCoinToday || 0}/${rewRes.watchCoinDailyCap || 60}
            </div>
          </div>
          <button id="btnDailyCheckin" class="primary-btn" ${rewRes.checkedInToday ? 'disabled' : ''}>
            ${rewRes.checkedInToday ? '✓ Checked In Today' : `🎁 Claim +${rewRes.nextCheckinBonus || 10} Coins`}
          </button>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
          ${(rewRes.storeTiers || []).map((t) => `
            <button class="pill-btn gold" data-redeem="${esc(t.id)}">👑 ${esc(t.label)} (${t.coins} 🪙)</button>
          `).join('')}
        </div>
      </div>

      <div class="panel-box">
        <h3 style="margin:0 0 12px">💎 Upgrade VIP Membership (bKash / Nagad / Rocket)</h3>
        <div class="kpi-grid">
          ${pkgs.map((p) => `
            <div class="kpi-card">
              <div style="color:var(--gold);font-weight:700">${esc(p.name || p.label)}</div>
              <b>৳${p.priceBdt}</b>
              <div style="font-size:12px;color:var(--muted);margin:4px 0 10px">${p.durationDays} Days • ${p.maxDevices} Devices</div>
              <button class="pill-btn sm crimson" data-buy="${esc(p.id)}" data-bl="${esc(p.name || p.label)}" data-bp="${p.priceBdt}">Select Plan</button>
            </div>
          `).join('')}
        </div>
        <div id="vipPayFormBox"></div>
      </div>
    `;

    host.querySelector('#btnLogout').onclick = async () => {
      try { await userApi('auth/logout', 'POST', { deviceId: state.deviceInfo.deviceId }); } catch {}
      saveAuth('', null);
      renderProfileTab(host);
    };

    host.querySelector('#btnDailyCheckin')?.addEventListener('click', async () => {
      try {
        const c = await userApi('rewards/checkin', 'POST', {});
        toast(`🎁 Earned +${c.earned || 10} Coins!`);
        renderProfileTab(host);
      } catch (e) { toast(e.message); }
    });

    host.querySelectorAll('[data-redeem]').forEach((b) => {
      b.onclick = async () => {
        try {
          await userApi('rewards/redeem', 'POST', { tierId: b.dataset.redeem });
          toast('👑 VIP unlocked with Watch Coins!');
          renderProfileTab(host);
        } catch (e) { toast(e.message); }
      };
    });

    host.querySelectorAll('[data-buy]').forEach((b) => {
      b.onclick = () => {
        const fBox = host.querySelector('#vipPayFormBox');
        fBox.innerHTML = `
          <div style="border-top:1px solid var(--border);padding-top:12px;margin-top:8px">
            <b>Submit Payment for ${esc(b.dataset.bl)} (৳${b.dataset.bp})</b>
            <div class="form-grid" style="margin-top:8px">
              <select id="payMethod" class="field-input"><option>bKash</option><option>Nagad</option><option>Rocket</option></select>
              <input id="paySender" class="field-input" placeholder="11-digit Sender Number" />
              <input id="payTrx" class="field-input" placeholder="Transaction ID (TrxID)" />
              <input id="payCoupon" class="field-input" placeholder="Coupon Code (optional)" />
            </div>
            <button id="paySubmitBtn" class="primary-btn" style="margin-top:10px">Submit Payment</button>
          </div>
        `;
        fBox.querySelector('#paySubmitBtn').onclick = async () => {
          try {
            await userApi('payments/submit', 'POST', {
              planId: b.dataset.buy,
              paymentMethod: fBox.querySelector('#payMethod').value,
              senderNumber: fBox.querySelector('#paySender').value.trim(),
              trxId: fBox.querySelector('#payTrx').value.trim(),
              couponCode: fBox.querySelector('#payCoupon').value.trim(),
              deviceId: state.deviceInfo.deviceId,
              deviceName: state.deviceInfo.deviceName,
            });
            toast('✅ Payment submitted! Pending approval.');
            fBox.innerHTML = '';
          } catch (e) { toast(e.message); }
        };
      };
    });
  } catch (err) {
    host.innerHTML = `<div class="panel-box">Error: ${esc(err.message)}</div>`;
  }
}

export async function renderAdminTab(host) {
  if (!state.user || (state.user.role !== 'admin' && !state.user.isAdmin)) {
    host.innerHTML = `<div class="panel-box">Admin permission required.</div>`;
    return;
  }

  let sub = 'dashboard';
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px">
      <h2 style="margin:0">🛡️ CinemaX Admin Control Panel</h2>
      <div class="chips-row" style="margin:0">
        <button class="pill-btn crimson" data-asub="dashboard">📊 Dashboard</button>
        <button class="pill-btn" data-asub="livetv">📡 Live TV Manager</button>
        <button class="pill-btn" data-asub="payments">💳 Payments</button>
        <button class="pill-btn" data-asub="users">👥 Users</button>
      </div>
    </div>
    <div id="adminSubBody"></div>
  `;

  const loadSub = async () => {
    host.querySelectorAll('[data-asub]').forEach((b) => b.classList.toggle('crimson', b.dataset.asub === sub));
    const body = host.querySelector('#adminSubBody');
    body.innerHTML = `<div class="panel-box">⏳ Loading ${esc(sub)}...</div>`;

    if (sub === 'dashboard') {
      const r = await userApi('admin/dashboard', 'GET');
      const s = r.stats || {};
      body.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card"><span>Total Users</span><b>${s.totalUsers || 0}</b></div>
          <div class="kpi-card"><span>Active VIP</span><b>${s.vipUsers || 0}</b></div>
          <div class="kpi-card"><span>Pending Payments</span><b>${s.pendingPayments || 0}</b></div>
          <div class="kpi-card"><span>Revenue (BDT)</span><b>৳${s.approvedRevenueBdt || 0}</b></div>
          <div class="kpi-card"><span>Pending Requests</span><b>${s.pendingRequests || 0}</b></div>
          <div class="kpi-card"><span>Open Reports</span><b>${s.openStreamReports || 0}</b></div>
        </div>
      `;
    } else if (sub === 'payments') {
      const r = await userApi('admin/payments', 'GET', null, { status: 'pending' });
      const pays = r.payments || [];
      body.innerHTML = `
        <div class="panel-box">
          <h3 style="margin:0 0 10px">💳 Pending Payments (${pays.length})</h3>
          <table class="data-table">
            <thead><tr><th>User</th><th>Plan</th><th>Method / TrxID</th><th>Amount</th><th>Actions</th></tr></thead>
            <tbody>
              ${pays.map((p) => `
                <tr>
                  <td>${esc(p.userName)}<br><small style="color:var(--muted)">${esc(p.userEmail)}</small></td>
                  <td>${esc(p.planLabel)}</td>
                  <td>${esc(p.paymentMethod)} • <b>${esc(p.trxId)}</b><br><small>${esc(p.senderNumber)}</small></td>
                  <td>৳${p.amountBdt}</td>
                  <td>
                    <button class="pill-btn sm green" data-app="${p.id}">Approve</button>
                    <button class="pill-btn sm danger" data-rej="${p.id}">Reject</button>
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="5">No pending payments</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
      body.querySelectorAll('[data-app]').forEach((b) => {
        b.onclick = async () => { await userApi('admin/payments/approve', 'POST', { id: Number(b.dataset.app) }); toast('Approved!'); loadSub(); };
      });
      body.querySelectorAll('[data-rej]').forEach((b) => {
        b.onclick = async () => { await userApi('admin/payments/reject', 'POST', { id: Number(b.dataset.rej), adminNote: 'Rejected' }); toast('Rejected'); loadSub(); };
      });
    } else if (sub === 'users') {
      const r = await userApi('admin/users', 'GET', null, { filter: 'all' });
      const users = r.users || [];
      body.innerHTML = `
        <div class="panel-box">
          <h3 style="margin:0 0 10px">👥 Registered Users (${users.length})</h3>
          <table class="data-table">
            <thead><tr><th>Name</th><th>Email</th><th>Plan / Coins</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${users.map((u) => `
                <tr>
                  <td>${esc(u.name)}</td>
                  <td>${esc(u.email)}</td>
                  <td>${u.isPremium ? '👑 VIP' : 'Free'} • 🪙 ${u.coins || 0}</td>
                  <td>${esc(u.status)}</td>
                  <td><button class="pill-btn sm danger" data-ban="${esc(u.uid)}" data-st="${u.status}">${u.status === 'banned' ? 'Unban' : 'Ban'}</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
      body.querySelectorAll('[data-ban]').forEach((b) => {
        b.onclick = async () => {
          const next = b.dataset.st === 'banned' ? 'active' : 'banned';
          await userApi('admin/users/update', 'POST', { uid: b.dataset.ban, status: next });
          toast(`User status -> ${next}`);
          loadSub();
        };
      });
    } else if (sub === 'livetv') {
      await renderAdminLiveManager(body);
    }
  };

  host.querySelectorAll('[data-asub]').forEach((b) => {
    b.onclick = () => { sub = b.dataset.asub; loadSub(); };
  });
  loadSub();
}

async function renderAdminLiveManager(body) {
  let ltFilter = 'all';
  const draw = async () => {
    const r = await userApi('admin/live/channels', 'GET', null, { filter: ltFilter });
    const list = r.channels || [];
    body.innerHTML = `
      <div class="panel-box">
        <h3 style="margin:0 0 8px">📥 1-Click Verified Provider Presets</h3>
        <label style="font-size:12.5px;color:var(--gold);display:inline-flex;align-items:center;gap:6px;margin-bottom:8px">
          <input type="checkbox" id="admLtReplace" /> Replace old channels first
        </label>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
          ${PRESET_PROVIDERS.map((p, i) => `<button class="pill-btn sm" data-pidx="${i}">${esc(p.label)}</button>`).join('')}
        </div>
        <div style="display:flex;gap:8px">
          <input id="admM3uUrl" class="field-input" placeholder="Custom .m3u/.m3u8 URL or paste #EXTM3U..." />
          <input id="admM3uLimit" type="number" class="field-input" value="600" style="width:90px" />
          <button id="admImportBtn" class="primary-btn">Import</button>
        </div>
      </div>

      <div class="panel-box">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div>
            <b>Active: ${r.activeCount || 0} • Inactive: ${r.inactiveCount || 0}</b>
            <span id="admScanMsg" style="margin-left:10px;color:#60A5FA;font-size:12px"></span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button id="admScanAllBtn" class="pill-btn sm green">⚡ 1-Click Scan All</button>
            <button id="admPurgeDeadBtn" class="pill-btn sm danger">🗑️ Delete Inactive</button>
            <button id="admClearAllBtn" class="pill-btn sm danger">🧹 Clear All</button>
            <select id="admLtFilter" class="select-sm">
              <option value="all" ${ltFilter === 'all' ? 'selected' : ''}>All</option>
              <option value="active" ${ltFilter === 'active' ? 'selected' : ''}>Active Only</option>
              <option value="inactive" ${ltFilter === 'inactive' ? 'selected' : ''}>Inactive</option>
            </select>
          </div>
        </div>
        <table class="data-table">
          <thead><tr><th>Title</th><th>Country / Type</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${list.slice(0, 120).map((c) => `
              <tr>
                <td><b>${esc(c.title)}</b></td>
                <td>${esc(c.country)} • ${esc(c.category)}</td>
                <td>${c.isActive ? '🟢 ACTIVE' : '🔴 INACTIVE'}</td>
                <td>
                  <button class="pill-btn sm" data-tog="${c.id}" data-act="${c.isActive ? 1 : 0}">${c.isActive ? 'Deactivate' : 'Activate'}</button>
                  <button class="pill-btn sm danger" data-del="${c.id}">Delete</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="4">No channels</td></tr>'}
          </tbody>
        </table>
      </div>
    `;

    const doImport = async (m3uText, limit) => {
      toast('⏳ Importing playlist...');
      try {
        const res = await userApi('admin/live/import-m3u', 'POST', {
          m3uText,
          limit,
          replaceExisting: body.querySelector('#admLtReplace').checked,
        });
        toast(`✅ Imported ${res.imported || 0} channels!`);
        draw();
      } catch (e) { toast(e.message); }
    };

    body.querySelectorAll('[data-pidx]').forEach((b) => {
      const p = PRESET_PROVIDERS[Number(b.dataset.pidx)];
      b.onclick = () => doImport(p.url, p.limit);
    });
    body.querySelector('#admImportBtn').onclick = () => {
      const v = body.querySelector('#admM3uUrl').value.trim();
      const lim = Number(body.querySelector('#admM3uLimit').value || 600);
      if (v) doImport(v, lim);
    };

    body.querySelector('#admScanAllBtn').onclick = async () => {
      const msg = body.querySelector('#admScanMsg');
      let offset = 0; let done = false;
      while (!done) {
        const s = await userApi('admin/live/scan-working', 'POST', { offset, limit: 25, timeoutSec: 4 });
        msg.textContent = `Checking ${Math.min(s.nextOffset, s.totalChannels)}/${s.totalChannels} (🟢 ${s.activeCount} / 🔴 ${s.inactiveCount})`;
        done = !!s.done;
        offset = s.nextOffset;
      }
      toast('✅ Server scan complete!');
      draw();
    };
    body.querySelector('#admPurgeDeadBtn').onclick = async () => {
      await userApi('admin/live/delete-inactive', 'POST', {});
      toast('Deleted inactive channels');
      draw();
    };
    body.querySelector('#admClearAllBtn').onclick = async () => {
      await userApi('admin/live/delete-all', 'POST', {});
      toast('Cleared all channels');
      draw();
    };
    body.querySelector('#admLtFilter').onchange = (e) => { ltFilter = e.target.value; draw(); };
    body.querySelectorAll('[data-tog]').forEach((b) => {
      b.onclick = async () => {
        await userApi('admin/live/batch-status', 'POST', { id: Number(b.dataset.tog), isActive: b.dataset.act !== '1' });
        draw();
      };
    });
    body.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => { await userApi('admin/live/delete', 'POST', { id: Number(b.dataset.del) }); draw(); };
    });
  };
  draw();
}
