const state = {
  products: [],
  stockReport: [],
  movements: [],
  opnames: [],
  receipts: [],
  issues: [],
  returns: [],
  categories: [],
  suppliers: [],
  profiles: [],
  currentProfile: null,
  view: 'dashboard',
  supabase: null,
  session: null,
  apiMode: 'backend',
};

const AUTH_SESSION_KEY = 'pancingku-auth-session';
const SUPABASE_CONFIG_KEY = 'pancingku-supabase-config';
const DEFAULT_SUPABASE = {
  url: 'https://jgozamfkazsgcuoihael.supabase.co',
  publishableKey: 'sb_publishable_G1UqqY5wrcHQyA0Eur1yvQ_To_yqsj',
};
const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('id-ID');
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const getCategoryName = (product) => product.category?.name || product.category_name || '';
const getSupplierName = (product) => product.supplier?.name || product.supplier_name || '';

function savedSupabaseConfig() {
  try {
    const config = JSON.parse(localStorage.getItem(SUPABASE_CONFIG_KEY) || 'null');
    return config?.url && config?.publishableKey ? config : null;
  } catch {
    localStorage.removeItem(SUPABASE_CONFIG_KEY);
    return null;
  }
}

function populateSupabaseConfig() {
  const config = savedSupabaseConfig() || state.supabase || DEFAULT_SUPABASE;
  byId('supabase-url').value = config.url || '';
  byId('supabase-key').value = config.publishableKey || '';
}

function saveSupabaseConfig() {
  const url = byId('supabase-url').value.trim().replace(/\/+$/, '');
  const publishableKey = byId('supabase-key').value.trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    byId('supabase-config-message').textContent = 'URL project tidak valid.';
    return;
  }
  if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname.endsWith('.supabase.co') || parsedUrl.pathname !== '/') {
    byId('supabase-config-message').textContent = 'Masukkan URL project Supabase, misalnya https://project-id.supabase.co.';
    return;
  }
  if (!publishableKey || publishableKey.toLowerCase().includes('service_role') || publishableKey.startsWith('sb_secret_')) {
    byId('supabase-config-message').textContent = 'Gunakan publishable key atau anon public key, bukan service_role/secret.';
    return;
  }
  state.supabase = { url, publishableKey };
  localStorage.setItem(SUPABASE_CONFIG_KEY, JSON.stringify(state.supabase));
  byId('supabase-config-message').textContent = 'Konfigurasi tersimpan di browser ini. Coba masuk kembali.';
  byId('auth-message').textContent = '';
}

function showLogin(message = '') {
  byId('app-shell').hidden = true;
  byId('auth-screen').hidden = false;
  byId('auth-message').textContent = message;
}

function showApp() {
  byId('auth-screen').hidden = true;
  byId('app-shell').hidden = false;
}

function reportDataLoadError(error) {
  const details = error.message || 'Permintaan data tidak berhasil.';
  const schemaMissing = /could not find the table|relation .* does not exist|schema cache/i.test(details);
  const message = schemaMissing
    ? `Database belum memakai skema terbaru. Jalankan backend/schema.sql di Supabase SQL Editor. Detail: ${details}`
    : `Login berhasil, tetapi data gagal dimuat: ${details}`;

  setConnection('offline', 'Data gagal dimuat');
  byId('data-error-message').textContent = message;
  byId('data-error-banner').hidden = false;
  byId('connection-state').title = message;
  if (state.session?.access_token) {
    showApp();
  } else {
    showLogin(message);
  }
}

function clearSession() {
  state.session = null;
  localStorage.removeItem(AUTH_SESSION_KEY);
}

function storeSession(session) {
  state.session = session;
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
}

async function authRequest(path, body, accessToken = '') {
  if (!state.supabase?.url || !state.supabase?.publishableKey) {
    throw new Error('Konfigurasi Supabase belum tersedia. Jalankan server aplikasi terlebih dahulu.');
  }
  const response = await fetch(`${state.supabase.url}/auth/v1/${path}`, {
    method: 'POST',
    headers: {
      apikey: state.supabase.publishableKey,
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.msg || payload.message || payload.error_description || 'Autentikasi gagal.');
  return payload;
}

async function refreshSession() {
  if (!state.session?.refresh_token) throw new Error('Sesi login berakhir. Silakan masuk kembali.');
  storeSession(await authRequest('token?grant_type=refresh_token', { refresh_token: state.session.refresh_token }));
}

async function directSupabase(path, options = {}) {
  const response = await fetch(`${state.supabase.url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: state.supabase.publishableKey,
      Authorization: `Bearer ${state.session.access_token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(payload?.message || payload?.details || 'Permintaan ke Supabase gagal.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function directApiRequest(path, options = {}) {
  const url = new URL(path, 'http://pancingku.local');
  const method = options.method || 'GET';
  const body = options.body ? JSON.parse(options.body) : {};
  const rpc = (name, args) => directSupabase(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

  if (url.pathname === '/api/dashboard' && method === 'GET') {
    const [products, movements] = await Promise.all([
      directSupabase('products?select=id,sku,name,unit,current_stock,min_stock,supplier_id,category:categories(name),supplier:suppliers(name)&order=current_stock.asc'),
      directSupabase('stock_movements?select=id,product_id,movement_type,quantity,stock_before,stock_after,reference,note,recorded_by,created_at,product:products(name,sku,unit),return_info:returns!stock_movements_return_id_fkey(stock_disposition)&order=created_at.desc,id.desc&limit=8'),
    ]);
    return { products, movements };
  }
  if (url.pathname === '/api/products' && method === 'GET') {
    const search = url.searchParams.get('search');
    const filter = search ? `&or=(name.ilike.*${encodeURIComponent(search)}*,sku.ilike.*${encodeURIComponent(search)}*)` : '';
    return directSupabase(`products?select=*,category:categories(id,name),supplier:suppliers(id,name)&order=name.asc${filter}`);
  }
  if (url.pathname === '/api/stock-report' && method === 'GET') {
    return directSupabase('stock_report?select=sku,name,unit,current_stock,min_stock&order=sku.asc');
  }
  if (url.pathname === '/api/products' && method === 'POST') return rpc('create_product', { product_data: body });

  const productMatch = url.pathname.match(/^\/api\/products\/([0-9a-f-]+)$/i);
  if (productMatch && method === 'PATCH') {
    return rpc('update_product', { product_id: productMatch[1], product_data: body });
  }
  if (productMatch && method === 'DELETE') return rpc('delete_product', { product_id: productMatch[1] });

  if (url.pathname === '/api/movements' && method === 'GET') {
    return directSupabase('stock_movements?select=*,product:products(id,name,sku,unit),return_info:returns!stock_movements_return_id_fkey(stock_disposition)&order=created_at.desc,id.desc&limit=500');
  }
  if (url.pathname === '/api/movements' && method === 'POST') {
    return rpc('record_inventory_document', { movement_data: body });
  }
  if (url.pathname === '/api/goods-receipts' && method === 'GET') {
    return directSupabase('goods_receipts?select=id,doc_no,receipt_date,product_id,quantity&order=created_at.desc&limit=500');
  }
  if (url.pathname === '/api/goods-issues' && method === 'GET') {
    return directSupabase('goods_issues?select=id,doc_no,issue_date,product_id,quantity&order=created_at.desc&limit=500');
  }
  if (url.pathname === '/api/returns' && method === 'GET') {
    return directSupabase('returns?select=id,receipt_id,issue_id,quantity,return_type,stock_disposition&order=created_at.desc&limit=1000');
  }
  if (url.pathname === '/api/opnames' && method === 'GET') {
    return directSupabase('stock_opnames?select=*,product:products(id,name,sku,unit),counter:profiles!stock_opnames_counted_by_fkey(full_name),recorder:profiles!stock_opnames_recorded_by_fkey(full_name),checker:profiles!stock_opnames_checked_by_fkey(full_name)&order=created_at.desc,id.desc&limit=500');
  }
  if (url.pathname === '/api/opnames' && method === 'POST') {
    return rpc('record_stock_opname', { opname_data: body });
  }
  const opnameActionMatch = url.pathname.match(/^\/api\/opnames\/([0-9a-f-]{36})\/(approve|reject)$/i);
  if (opnameActionMatch && method === 'POST') {
    const [, opnameId, action] = opnameActionMatch;
    return action.toLowerCase() === 'approve'
      ? rpc('approve_stock_opname', { opname_id: opnameId })
      : rpc('reject_stock_opname', { opname_id: opnameId, rejection_reason: body.rejection_reason });
  }
  if (url.pathname === '/api/profiles' && method === 'GET') {
    return directSupabase('profiles?select=id,full_name,role&order=full_name.asc');
  }
  if (url.pathname === '/api/stock-card' && method === 'GET') {
    const productId = url.searchParams.get('product_id');
    if (!productId || !/^[0-9a-f-]{36}$/i.test(productId)) throw new Error('Pilih barang yang valid untuk melihat kartu gudang.');
    return directSupabase(`stock_movements?select=*,opname:stock_opnames(counted_by,system_stock,physical_stock,difference),return_info:returns!stock_movements_return_id_fkey(stock_disposition)&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc,id.asc`);
  }

  const masterMatch = url.pathname.match(/^\/api\/(categories|suppliers)(?:\/([0-9a-f-]+))?$/i);
  if (masterMatch) {
    const [, table, id] = masterMatch;
    if (!id && method === 'GET') return directSupabase(`${table}?select=*&order=name.asc`);
    if (!id && method === 'POST') {
      const rows = await directSupabase(table, {
        method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(body),
      });
      return rows[0];
    }
    if (id && method === 'PATCH') {
      const rows = await directSupabase(`${table}?id=eq.${id}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(body),
      });
      if (!rows.length) throw new Error('Data tidak ditemukan.');
      return rows[0];
    }
    if (id && method === 'DELETE') {
      await directSupabase(`${table}?id=eq.${id}`, { method: 'DELETE' });
      return { ok: true };
    }
  }
  throw new Error('Rute tidak ditemukan.');
}

async function request(path, options = {}, retryAuth = true) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.session?.access_token) headers.Authorization = `Bearer ${state.session.access_token}`;
  if (state.supabase?.publishableKey) headers['x-supabase-publishable-key'] = state.supabase.publishableKey;
  let response;
  let payload;
  if (state.apiMode === 'direct') {
    try {
      payload = await directApiRequest(path, { ...options, headers });
      response = { ok: true, status: 200 };
    } catch (error) {
      response = { ok: false, status: error.status || 500 };
      payload = { message: error.message };
    }
  } else {
    response = await fetch(path, { ...options, headers });
    payload = await response.json().catch(() => ({}));
  }
  if (response.status === 401 && retryAuth && state.session?.refresh_token) {
    try {
      await refreshSession();
      return request(path, options, false);
    } catch (error) {
      clearSession();
      showLogin('Sesi login berakhir. Silakan masuk kembali.');
      throw error;
    }
  }
  if (!response.ok) throw new Error(payload.message || 'Permintaan tidak berhasil.');
  return payload;
}

function setConnection(kind, text) {
  const node = byId('connection-state');
  node.className = `connection ${kind}`;
  node.querySelector('span').textContent = text;
  node.title = text;
}

async function loadData() {
  const [dashboard, stockReport, categories, suppliers, profiles, movements, opnames, receipts, issues, returns] = await Promise.all([
    request('/api/dashboard'),
    request('/api/stock-report'),
    request('/api/categories'),
    request('/api/suppliers'),
    request('/api/profiles'),
    request('/api/movements'),
    request('/api/opnames'),
    request('/api/goods-receipts'),
    request('/api/goods-issues'),
    request('/api/returns'),
  ]);
  state.products = dashboard.products || [];
  state.stockReport = stockReport || [];
  state.movements = movements || [];
  state.opnames = opnames || [];
  state.receipts = receipts || [];
  state.issues = issues || [];
  state.returns = returns || [];
  state.categories = categories || [];
  state.suppliers = suppliers || [];
  state.profiles = profiles || [];
  byId('data-error-banner').hidden = true;
  byId('data-error-message').textContent = '';
  setConnection('online', 'Sistem persediaan terhubung');
  render();
}

async function initialize() {
  const savedConfig = savedSupabaseConfig();
  const isGitHubPages = window.location.hostname.endsWith('.github.io');
  if (window.location.protocol === 'file:' || isGitHubPages) {
    state.supabase = savedConfig || DEFAULT_SUPABASE;
    state.apiMode = 'direct';
  } else {
    try {
      state.supabase = await request('/api/auth/config');
      if (savedConfig) state.supabase = savedConfig;
    } catch (error) {
      const localDevelopmentHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      if (!localDevelopmentHost) {
        showLogin(`Server belum siap: ${error.message}.`);
        setConnection('offline', 'Server tidak tersedia');
        return;
      }
      state.supabase = savedConfig || DEFAULT_SUPABASE;
      state.apiMode = 'direct';
    }
  }
  populateSupabaseConfig();

  try {
    state.session = JSON.parse(localStorage.getItem(AUTH_SESSION_KEY) || 'null');
  } catch {
    clearSession();
  }
  if (!state.session?.access_token) {
    showLogin();
    return;
  }

  byId('user-email').textContent = state.session.user?.email || '';
  showApp();
  try {
    await loadData();
  } catch (error) {
    reportDataLoadError(error);
  }
}

async function signIn(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  byId('auth-message').textContent = 'Memeriksa akun...';
  let session;
  try {
    session = await authRequest('token?grant_type=password', {
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
    });
  } catch (error) {
    const message = error.message.toLowerCase();
    byId('auth-message').textContent = message.includes('invalid login credentials')
      ? 'Email atau kata sandi tidak sesuai. Pastikan akun sudah dibuat dan email dikonfirmasi.'
      : message.includes('email not confirmed')
        ? 'Email belum dikonfirmasi pada Supabase Authentication.'
        : message.includes('invalid api key')
          ? 'Supabase menolak API key. Buka Pengaturan koneksi Supabase, lalu masukkan publishable/anon key yang aktif dari project yang sama.'
          : error.message;
    showLogin(byId('auth-message').textContent);
    submit.disabled = false;
    return;
  }

  storeSession(session);
  byId('user-email').textContent = session.user?.email || '';
  showApp();
  try {
    await loadData();
    form.reset();
    byId('auth-message').textContent = '';
  } catch (error) {
    reportDataLoadError(error);
  } finally {
    submit.disabled = false;
  }
}

async function signOut() {
  if (state.session?.access_token) {
    try {
      await authRequest('logout', {}, state.session.access_token);
    } catch (error) {
      console.warn('Sesi tidak dapat ditutup pada server:', error.message);
    }
  }
  clearSession();
  byId('login-form').reset();
  showLogin();
}

function getStats() {
  return {
    productCount: state.products.length,
    totalUnits: state.products.reduce((total, product) => total + Number(product.current_stock || 0), 0),
    lowStockCount: state.products.filter((product) => Number(product.current_stock) <= Number(product.min_stock)).length,
    categoryCount: state.categories.length,
  };
}

function render() {
  state.currentProfile = state.profiles.find((profile) => profile.id === state.session?.user?.id) || null;
  const isOwner = state.currentProfile?.role === 'owner';
  document.querySelectorAll('[data-owner-only]').forEach((element) => {
    element.hidden = !isOwner;
  });
  renderStats();
  renderLowStock();
  renderRecentMovements();
  renderProducts();
  renderStockReport();
  renderMovements();
  renderOpnames();
  renderMasters();
  updateProductOptions();
  updateOpnamePeopleOptions();
  updateMovementFields();
  updateStockCardOptions();
  byId('product-count').textContent = number.format(state.products.length);
  updateOpnameSystemStock();
  if (byId('stock-card-product').value) loadStockCard(byId('stock-card-product').value);
}

function renderStats() {
  const stats = getStats();
  byId('stat-products').textContent = number.format(stats.productCount);
  byId('stat-units').textContent = number.format(stats.totalUnits);
  byId('stat-low').textContent = number.format(stats.lowStockCount);
  byId('stat-categories').textContent = number.format(stats.categoryCount);
}

function renderLowStock() {
  const lowStock = state.products
    .filter((product) => Number(product.current_stock) <= Number(product.min_stock))
    .sort((a, b) => Number(a.current_stock) - Number(b.current_stock));
  byId('low-stock-list').innerHTML = lowStock.length
    ? lowStock.map((product) => `<div class="stock-row"><div><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.sku)}</small></div><span class="stock-chip low">${number.format(product.current_stock)} ${escapeHtml(product.unit || 'pcs')}</span></div>`).join('')
    : '<div class="quiet-state">Tidak ada barang yang berada di bawah batas minimum.</div>';
}

function movementLabel(type, disposition) {
  if (type === 'SALES_RETURN' && disposition === 'QUARANTINE') return 'Retur penjualan · karantina';
  return ({
    OPENING: 'Saldo awal',
    PURCHASE: 'Pembelian · masuk',
    SALE: 'Penjualan · keluar',
    PURCHASE_RETURN: 'Retur pembelian · keluar',
    SALES_RETURN: 'Retur penjualan · masuk',
    ADJUSTMENT: 'Penyesuaian opname',
  })[type] || 'Aktivitas gudang';
}

function movementClass(type, disposition) {
  if (type === 'SALES_RETURN' && disposition === 'QUARANTINE') return 'adjust';
  return ['OPENING', 'PURCHASE', 'SALES_RETURN'].includes(type) ? 'in' : ['SALE', 'PURCHASE_RETURN'].includes(type) ? 'out' : 'adjust';
}

function movementDisposition(movement) {
  return movement.return_info?.stock_disposition;
}

function formatDate(value) {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));
}

function movementProduct(movement) {
  return movement.product?.name || state.products.find((product) => product.id === movement.product_id)?.name || 'Barang';
}

function renderRecentMovements() {
  const recent = state.movements.slice(0, 5);
  byId('recent-movements').innerHTML = recent.length
    ? recent.map((item) => `<div class="recent-row"><span><strong>${escapeHtml(movementProduct(item))}</strong><small>${escapeHtml(formatDate(item.created_at))}</small></span><span class="type-pill ${movementClass(item.movement_type, movementDisposition(item))}">${movementLabel(item.movement_type, movementDisposition(item))}</span><strong>${number.format(item.quantity)} ${escapeHtml(item.product?.unit || '')}</strong></div>`).join('')
    : '<div class="quiet-state">Belum ada aktivitas persediaan.</div>';
}

function renderProducts() {
  const query = byId('product-search').value.trim().toLocaleLowerCase('id');
  const filtered = state.products.filter((product) => `${product.name} ${product.sku}`.toLocaleLowerCase('id').includes(query));
  byId('product-results').textContent = `${filtered.length} barang`;
  byId('products-empty').classList.toggle('visible', state.products.length === 0);
  byId('products-table').closest('.table-scroll').style.display = filtered.length ? '' : 'none';
  byId('products-table').innerHTML = filtered.map((product) => {
    const isLow = Number(product.current_stock) <= Number(product.min_stock);
    return `<tr>
      <td>${escapeHtml(product.sku)}</td>
      <td><strong>${escapeHtml(product.name)}</strong><small class="cell-subtitle">${escapeHtml(getSupplierName(product))}</small></td>
      <td>${escapeHtml(getCategoryName(product) || '—')}</td>
      <td><span class="stock-chip ${isLow ? 'low' : ''}">${number.format(product.current_stock)} ${escapeHtml(product.unit || 'pcs')}</span></td>
      <td>${number.format(product.min_stock)} ${escapeHtml(product.unit || 'pcs')}</td>
      <td>${state.currentProfile?.role === 'owner' ? `<span class="row-actions"><button class="row-action" data-edit-product="${escapeHtml(product.id)}" aria-label="Edit ${escapeHtml(product.name)}" title="Edit barang">Edit</button><button class="row-action danger" data-delete-product="${escapeHtml(product.id)}" aria-label="Hapus ${escapeHtml(product.name)}" title="Hapus barang">Hapus</button></span>` : '—'}</td>
    </tr>`;
  }).join('');
  if (state.products.length && !filtered.length) {
    byId('products-table').innerHTML = '<tr><td colspan="6" class="table-no-results">Tidak ada barang yang cocok dengan pencarian.</td></tr>';
    byId('products-table').closest('.table-scroll').style.display = '';
  }
}

function renderStockReport() {
  const rows = byId('stock-report-table');
  const hasProducts = state.stockReport.length > 0;
  byId('stock-report-results').textContent = `${number.format(state.stockReport.length)} barang`;
  byId('stock-report-empty').classList.toggle('visible', !hasProducts);
  rows.closest('.table-scroll').style.display = hasProducts ? '' : 'none';
  rows.innerHTML = state.stockReport.map((product) => `<tr>
    <td>${escapeHtml(product.sku)}</td>
    <td><strong>${escapeHtml(product.name)}</strong></td>
    <td>${escapeHtml(product.unit || 'pcs')}</td>
    <td>${number.format(product.current_stock)}</td>
    <td>${number.format(product.min_stock)}</td>
  </tr>`).join('');
}

function renderMovements() {
  const rows = byId('movements-table');
  byId('movement-results').textContent = `${state.movements.length} aktivitas`;
  byId('movements-empty').classList.toggle('visible', state.movements.length === 0);
  rows.closest('.table-scroll').style.display = state.movements.length ? '' : 'none';
  rows.innerHTML = state.movements.map((item) => `<tr>
    <td>${escapeHtml(formatDate(item.created_at))}</td>
    <td><strong>${escapeHtml(movementProduct(item))}</strong><small class="cell-subtitle">${escapeHtml(item.product?.sku || '')}</small></td>
    <td><span class="type-pill ${movementClass(item.movement_type, movementDisposition(item))}">${movementLabel(item.movement_type, movementDisposition(item))}</span></td>
    <td>${number.format(item.quantity)} ${escapeHtml(item.product?.unit || '')}</td>
    <td>${number.format(item.stock_before)} → ${number.format(item.stock_after)}</td>
    <td>${escapeHtml([item.reference, item.note].filter(Boolean).join(' · ') || '—')}</td>
    <td>${escapeHtml(item.recorded_by || '—')}</td>
  </tr>`).join('');
}

function formatDifference(value) {
  const difference = Number(value);
  return `${difference > 0 ? '+' : ''}${number.format(difference)}`;
}

function renderOpnames() {
  byId('opname-results').textContent = `${state.opnames.length} opname`;
  byId('opnames-empty').classList.toggle('visible', state.opnames.length === 0);
  const rows = byId('opnames-table');
  rows.closest('.table-scroll').style.display = state.opnames.length ? '' : 'none';
  rows.innerHTML = state.opnames.map((opname) => {
    const canReview = opname.status === 'PENDING_APPROVAL' && state.session?.user?.id !== opname.recorded_by;
    const actions = canReview
      ? `<span class="row-actions"><button class="row-action" data-approve-opname="${escapeHtml(opname.id)}">Setujui</button><button class="row-action danger" data-reject-opname="${escapeHtml(opname.id)}">Tolak</button></span>`
      : '—';
    const note = [opname.note, opname.approval_note].filter(Boolean).join(' · ');
    return `<tr>
    <td>${escapeHtml(formatDate(opname.created_at))}</td>
    <td><strong>${escapeHtml(opname.product?.name || 'Barang')}</strong><small class="cell-subtitle">${escapeHtml(opname.product?.sku || '')}</small></td>
    <td>${number.format(opname.system_stock)}</td>
    <td>${number.format(opname.physical_stock)}</td>
    <td><strong class="${Number(opname.difference) === 0 ? '' : Number(opname.difference) > 0 ? 'positive' : 'negative'}">${formatDifference(opname.difference)}</strong></td>
    <td><span class="type-pill ${opname.status === 'APPROVED' ? 'in' : opname.status === 'REJECTED' ? 'out' : 'adjust'}">${escapeHtml(opnameStatusLabel(opname.status))}</span></td>
    <td>${escapeHtml(opname.counter?.full_name || opname.counted_by_legacy || '—')}</td>
    <td>${escapeHtml(opname.recorder?.full_name || opname.recorded_by_legacy || '—')}</td>
    <td>${escapeHtml(opname.checker?.full_name || '—')}</td>
    <td>${escapeHtml(note || '—')}</td>
    <td>${actions}</td>
  </tr>`;
  }).join('');
}

function opnameStatusLabel(status) {
  return ({
    DRAFT: 'Draft',
    IN_PROGRESS: 'Sedang dihitung',
    PENDING_APPROVAL: 'Menunggu persetujuan',
    APPROVED: 'Disetujui',
    REJECTED: 'Ditolak',
  })[status] || '—';
}

function renderMasters() {
  const isOwner = state.currentProfile?.role === 'owner';
  const renderList = (items, table) => items.length
    ? items.map((item) => `<div class="master-item"><strong>${escapeHtml(item.name)}</strong>${isOwner ? `<span class="row-actions"><button class="row-action" data-edit-master="${table}" data-master-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">Edit</button><button class="row-action danger" data-delete-master="${table}" data-master-id="${escapeHtml(item.id)}" aria-label="Hapus ${escapeHtml(item.name)}">Hapus</button></span>` : ''}</div>`).join('')
    : '<div class="quiet-state">Belum ada data.</div>';
  byId('categories-list').innerHTML = renderList(state.categories, 'categories');
  byId('suppliers-list').innerHTML = renderList(state.suppliers, 'suppliers');
  byId('category-options').innerHTML = state.categories.map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join('');
  byId('supplier-options').innerHTML = state.suppliers.map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join('');
}

function updateProductOptions() {
  const options = '<option value="">Pilih barang</option>' + state.products.map((product) =>
    `<option value="${escapeHtml(product.id)}">${escapeHtml(product.sku)} · ${escapeHtml(product.name)} (stok ${number.format(product.current_stock)})</option>`
  ).join('');
  for (const select of [byId('movement-form').elements.product_id, byId('opname-form').elements.product_id]) {
    const selected = select.value;
    select.innerHTML = options;
    if (state.products.some((product) => product.id === selected)) select.value = selected;
  }
  const supplierSelect = byId('movement-form').elements.supplier_id;
  const selectedSupplier = supplierSelect.value;
  supplierSelect.innerHTML = '<option value="">Pilih pemasok</option>' + state.suppliers.map((supplier) =>
    `<option value="${escapeHtml(supplier.id)}">${escapeHtml(supplier.name)}</option>`
  ).join('');
  if (state.suppliers.some((supplier) => supplier.id === selectedSupplier)) supplierSelect.value = selectedSupplier;
}

function updateOpnamePeopleOptions() {
  const select = byId('opname-form').elements.counted_by;
  const selected = select.value;
  select.innerHTML = '<option value="">Pilih petugas penghitung</option>' + state.profiles.map((profile) =>
    `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.full_name || 'Pengguna')}</option>`
  ).join('');
  if (state.profiles.some((profile) => profile.id === selected)) select.value = selected;
}

function updateMovementFields() {
  const form = byId('movement-form');
  const kind = form.elements.movement_type.value;
  const isPurchase = kind === 'PURCHASE';
  const sourceKind = kind === 'PURCHASE_RETURN' ? 'receipt' : kind === 'SALES_RETURN' ? 'issue' : '';
  const supplierField = byId('movement-supplier-field');
  const sourceField = byId('movement-source-field');
  const dispositionField = byId('movement-disposition-field');
  const supplierSelect = form.elements.supplier_id;
  const sourceSelect = form.elements.source_document_id;
  supplierField.hidden = !isPurchase;
  supplierSelect.required = isPurchase;
  sourceField.hidden = !sourceKind;
  sourceSelect.required = Boolean(sourceKind);
  const needsDisposition = kind === 'SALES_RETURN';
  dispositionField.hidden = !needsDisposition;
  form.elements.stock_disposition.required = needsDisposition;
  if (!needsDisposition) form.elements.stock_disposition.value = '';
  const productId = form.elements.product_id.value;
  const product = state.products.find((item) => item.id === productId);
  const availableDocuments = sourceKind === 'receipt' ? state.receipts : state.issues;
  const sourceIdField = sourceKind === 'receipt' ? 'receipt_id' : 'issue_id';
  const returnedQuantities = new Map();
  for (const returned of state.returns) {
    const sourceId = returned[sourceIdField];
    if (sourceId) returnedQuantities.set(sourceId, (returnedQuantities.get(sourceId) || 0) + Number(returned.quantity));
  }
  const previous = sourceSelect.value;
  sourceSelect.innerHTML = '<option value="">Pilih dokumen asal</option>' + availableDocuments
    .filter((document) => !productId || document.product_id === productId)
    .map((document) => {
      const remaining = Number(document.quantity) - (returnedQuantities.get(document.id) || 0);
      return { document, remaining };
    })
    .filter(({ remaining }) => remaining > 0)
    .map(({ document, remaining }) => `<option value="${escapeHtml(document.id)}" data-remaining="${remaining}">${escapeHtml(document.doc_no)} · sisa ${number.format(remaining)} ${escapeHtml(product?.unit || 'unit')}</option>`)
    .join('');
  if ([...sourceSelect.options].some((option) => option.value === previous)) sourceSelect.value = previous;
  const selectedSource = sourceSelect.selectedOptions[0];
  form.elements.quantity.max = selectedSource?.dataset.remaining || '';
}

function updateOpnameSystemStock() {
  const product = state.products.find((item) => item.id === byId('opname-form').elements.product_id.value);
  byId('opname-system-stock').textContent = product
    ? `${number.format(product.current_stock)} ${product.unit || 'pcs'}`
    : 'Pilih barang';
}

function updateStockCardOptions() {
  const select = byId('stock-card-product');
  const selected = select.value;
  select.innerHTML = '<option value="">Pilih barang untuk melihat kartu</option>' + state.products.map((product) =>
    `<option value="${escapeHtml(product.id)}">${escapeHtml(product.sku)} · ${escapeHtml(product.name)}</option>`,
  ).join('');
  if (state.products.some((product) => product.id === selected)) select.value = selected;
}

async function loadStockCard(productId) {
  const product = state.products.find((item) => item.id === productId);
  const empty = byId('stock-card-empty');
  const rows = byId('stock-card-table');
  if (!product) {
    rows.innerHTML = '';
    byId('stock-card-results').textContent = '0 catatan';
    byId('stock-card-summary').hidden = true;
    empty.innerHTML = '<strong>Pilih barang untuk membuat kartu gudang</strong><p>Kartu menampilkan saldo berjalan, mutasi, dan penyesuaian stok opname.</p>';
    empty.classList.add('visible');
    return;
  }
  try {
    const movements = await request(`/api/stock-card?product_id=${encodeURIComponent(productId)}`);
    if (byId('stock-card-product').value !== productId) return;
    byId('stock-card-results').textContent = `${movements.length} catatan`;
    byId('stock-card-summary').innerHTML = `<span><small>Kode barang</small><strong>${escapeHtml(product.sku)}</strong></span><span><small>Nama barang</small><strong>${escapeHtml(product.name)}</strong></span><span><small>Saldo terkini</small><strong>${number.format(product.current_stock)} ${escapeHtml(product.unit || 'pcs')}</strong></span>`;
    byId('stock-card-summary').hidden = false;
    empty.classList.toggle('visible', movements.length === 0);
    empty.innerHTML = '<strong>Belum ada pergerakan untuk barang ini</strong><p>Aktivitas gudang dan stok opname akan tampil di kartu ini.</p>';
    rows.innerHTML = movements.map((movement) => {
      const delta = Number(movement.stock_after) - Number(movement.stock_before);
      const incoming = delta > 0 ? delta : '';
      const outgoing = delta < 0 ? Math.abs(delta) : '';
      return `<tr>
        <td>${escapeHtml(formatDate(movement.created_at))}</td>
        <td><span class="type-pill ${movementClass(movement.movement_type, movementDisposition(movement))}">${movementLabel(movement.movement_type, movementDisposition(movement))}</span></td>
        <td>${escapeHtml([movement.reference, movement.note].filter(Boolean).join(' · ') || '—')}</td>
        <td>${incoming === '' ? '—' : number.format(incoming)}</td><td>${outgoing === '' ? '—' : number.format(outgoing)}</td>
        <td><strong>${number.format(movement.stock_after)} ${escapeHtml(product.unit || 'pcs')}</strong></td>
        <td>${escapeHtml(movement.recorded_by || '—')}</td>
      </tr>`;
    }).join('');
  } catch (error) {
    showToast(`Kartu gudang gagal dimuat: ${error.message}`, true);
  }
}

function setView(view) {
  state.view = view;
  document.querySelectorAll('.view').forEach((section) => section.classList.toggle('active', section.id === `view-${view}`));
  document.querySelectorAll('.nav-link').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  const labels = {
    dashboard: 'Ringkasan', products: 'Data barang', 'stock-report': 'Laporan stok', movements: 'Aktivitas gudang',
    opnames: 'Stok opname', 'stock-card': 'Kartu gudang', masters: 'Kategori & pemasok',
  };
  byId('breadcrumb-title').textContent = labels[view];
  byId('sidebar').classList.remove('open');
}

let toastTimer;
function showToast(message, error = false) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3500);
}

function openProductEditor(id) {
  const product = state.products.find((item) => item.id === id);
  if (!product) return;
  const form = byId('product-form');
  form.reset();
  form.dataset.editId = id;
  form.elements.sku.value = product.sku;
  form.elements.name.value = product.name;
  form.elements.category_name.value = getCategoryName(product);
  form.elements.supplier_name.value = getSupplierName(product);
  form.elements.unit.value = product.unit || 'pcs';
  form.elements.min_stock.value = product.min_stock;
  byId('product-dialog-title').textContent = 'Edit data barang';
  byId('product-submit').textContent = 'Simpan perubahan';
  byId('product-dialog').showModal();
}

function openMasterDialog(table, id = '') {
  const form = byId('master-form');
  const item = (table === 'categories' ? state.categories : state.suppliers).find((entry) => entry.id === id);
  form.reset();
  form.dataset.table = table;
  form.dataset.editId = id;
  byId('supplier-fields').hidden = table !== 'suppliers';
  byId('master-dialog-title').textContent = `${id ? 'Edit' : 'Tambah'} ${table === 'categories' ? 'kategori' : 'pemasok'}`;
  byId('master-submit').textContent = id ? 'Simpan perubahan' : 'Simpan';
  if (item) {
    form.elements.name.value = item.name;
    if (table === 'suppliers') {
      form.elements.phone.value = item.phone || '';
      form.elements.email.value = item.email || '';
    }
  }
  byId('master-dialog').showModal();
}

function openDialog(id) {
  if (['movement-dialog', 'opname-dialog'].includes(id) && !state.products.length) {
    showToast('Tambahkan data barang terlebih dahulu.', true);
    return;
  }
  if (id === 'product-dialog') {
    const form = byId('product-form');
    form.reset();
    delete form.dataset.editId;
    form.elements.unit.value = 'pcs';
    form.elements.min_stock.value = '5';
    byId('product-dialog-title').textContent = 'Tambah barang';
    byId('product-submit').textContent = 'Simpan barang';
  }
  if (id === 'movement-dialog') {
    const form = byId('movement-form');
    form.reset();
    form.elements.movement_type.value = 'PURCHASE';
    form.elements.supplier_id.required = true;
    byId('movement-dialog-title').textContent = 'Catat aktivitas gudang';
    byId('movement-submit').textContent = 'Simpan aktivitas';
    updateMovementFields();
  }
  if (id === 'opname-dialog') {
    byId('opname-form').reset();
    byId('opname-form').elements.counted_by.value = state.session?.user?.id || '';
    updateOpnameSystemStock();
  }
  byId(id).showModal();
}

function closeDialog(dialog) {
  if (dialog?.open) dialog.close();
}

async function saveProduct(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const editId = form.dataset.editId || '';
  const values = Object.fromEntries(new FormData(form));
  const product = {
    sku: values.sku.trim().toUpperCase(),
    name: values.name.trim(),
    category_name: values.category_name.trim(),
    supplier_name: values.supplier_name.trim(),
    unit: values.unit.trim(),
    min_stock: Number(values.min_stock),
  };
  if (state.products.some((item) => item.id !== editId && item.sku.toLocaleUpperCase('id') === product.sku)) {
    showToast('Kode barang sudah digunakan.', true);
    return;
  }
  try {
    const path = editId ? `/api/products/${encodeURIComponent(editId)}` : '/api/products';
    await request(path, { method: editId ? 'PATCH' : 'POST', body: JSON.stringify(product) });
    await loadData();
    closeDialog(byId('product-dialog'));
    delete form.dataset.editId;
    showToast(editId ? 'Data barang diperbarui.' : 'Barang berhasil ditambahkan.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function saveMovement(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const payload = {
    product_id: values.product_id,
    movement_type: values.movement_type,
    quantity: Number(values.quantity),
    supplier_id: values.supplier_id || '',
    source_document_id: values.source_document_id || '',
    stock_disposition: values.stock_disposition || '',
    reference: values.reference.trim(),
    note: values.note.trim(),
  };
  const product = state.products.find((item) => item.id === payload.product_id);
  if (!product) return showToast('Pilih barang yang tersedia.', true);
  if (['SALE', 'PURCHASE_RETURN'].includes(payload.movement_type) && payload.quantity > Number(product.current_stock)) {
    return showToast(`Stok tidak mencukupi. Saldo saat ini ${number.format(product.current_stock)} ${product.unit}.`, true);
  }
  try {
    await request('/api/movements', { method: 'POST', body: JSON.stringify(payload) });
    await loadData();
    closeDialog(byId('movement-dialog'));
    form.reset();
    showToast('Aktivitas gudang berhasil dicatat.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function saveOpname(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const product = state.products.find((item) => item.id === values.product_id);
  if (!product) return showToast('Pilih barang yang tersedia.', true);
  try {
    const result = await request('/api/opnames', {
      method: 'POST',
      body: JSON.stringify({
        product_id: values.product_id,
        physical_stock: Number(values.physical_stock),
        counted_by: values.counted_by,
        reference: values.reference.trim(),
        note: values.note.trim(),
      }),
    });
    await loadData();
    closeDialog(byId('opname-dialog'));
    form.reset();
    showToast('Hasil stok opname dikirim untuk persetujuan. Saldo belum berubah.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function reviewOpname(id, decision) {
  const opname = state.opnames.find((item) => item.id === id);
  if (!opname || opname.status !== 'PENDING_APPROVAL') return;
  if (state.session?.user?.id === opname.recorded_by) {
    showToast('Pencatat tidak dapat memeriksa opname yang dicatatnya sendiri.', true);
    return;
  }
  let rejectionReason = '';
  if (decision === 'reject') {
    rejectionReason = window.prompt('Tuliskan alasan penolakan stok opname:')?.trim() || '';
    if (!rejectionReason) return;
  } else if (!window.confirm('Setujui hasil opname? Saldo barang akan disesuaikan ke jumlah fisik.')) {
    return;
  }

  try {
    await request(`/api/opnames/${encodeURIComponent(id)}/${decision}`, {
      method: 'POST',
      body: JSON.stringify(decision === 'reject' ? { rejection_reason: rejectionReason } : {}),
    });
    await loadData();
    showToast(decision === 'approve' ? 'Stok opname disetujui dan saldo telah disesuaikan.' : 'Stok opname ditolak.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function saveMaster(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const table = form.dataset.table;
  const editId = form.dataset.editId || '';
  const values = Object.fromEntries(new FormData(form));
  const payload = table === 'categories'
    ? { name: values.name.trim() }
    : { name: values.name.trim(), phone: values.phone.trim() || null, email: values.email.trim() || null };
  const list = table === 'categories' ? state.categories : state.suppliers;
  if (list.some((item) => item.id !== editId && item.name.toLocaleLowerCase('id') === payload.name.toLocaleLowerCase('id'))) {
    return showToast('Nama data sudah digunakan.', true);
  }
  try {
    const path = editId ? `/api/${table}/${encodeURIComponent(editId)}` : `/api/${table}`;
    await request(path, { method: editId ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    await loadData();
    closeDialog(byId('master-dialog'));
    delete form.dataset.table;
    delete form.dataset.editId;
    showToast(editId ? 'Data pendukung diperbarui.' : 'Data pendukung ditambahkan.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function deleteProduct(id) {
  const product = state.products.find((item) => item.id === id);
  if (!product || !window.confirm(`Hapus barang "${product.name}"? Barang yang memiliki riwayat persediaan tidak dapat dihapus.`)) return;
  try {
    await request(`/api/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadData();
    showToast('Data barang dihapus.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function deleteMaster(table, id) {
  const list = table === 'categories' ? state.categories : state.suppliers;
  const item = list.find((entry) => entry.id === id);
  if (!item) return;
  if (!window.confirm(`Hapus ${table === 'categories' ? 'kategori' : 'pemasok'} "${item.name}"?`)) return;
  try {
    await request(`/api/${table}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadData();
    showToast('Data dihapus. Barang terkait tetap tersimpan.');
  } catch (error) {
    showToast(error.message, true);
  }
}

document.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const viewButton = target.closest('[data-view]');
  if (viewButton) return setView(viewButton.dataset.view);
  const openButton = target.closest('[data-open]');
  if (openButton) return openDialog(openButton.dataset.open);
  const closeButton = target.closest('[data-close]');
  if (closeButton) return closeDialog(closeButton.closest('dialog'));
  const deleteButton = target.closest('[data-delete-product]');
  if (deleteButton) deleteProduct(deleteButton.dataset.deleteProduct);
  const editProductButton = target.closest('[data-edit-product]');
  if (editProductButton) openProductEditor(editProductButton.dataset.editProduct);
  const addMasterButton = target.closest('[data-add-master]');
  if (addMasterButton) openMasterDialog(addMasterButton.dataset.addMaster);
  const editMasterButton = target.closest('[data-edit-master]');
  if (editMasterButton) openMasterDialog(editMasterButton.dataset.editMaster, editMasterButton.dataset.masterId);
  const deleteMasterButton = target.closest('[data-delete-master]');
  if (deleteMasterButton) deleteMaster(deleteMasterButton.dataset.deleteMaster, deleteMasterButton.dataset.masterId);
  const approveOpnameButton = target.closest('[data-approve-opname]');
  if (approveOpnameButton) reviewOpname(approveOpnameButton.dataset.approveOpname, 'approve');
  const rejectOpnameButton = target.closest('[data-reject-opname]');
  if (rejectOpnameButton) reviewOpname(rejectOpnameButton.dataset.rejectOpname, 'reject');
});

document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
});
byId('product-search').addEventListener('input', renderProducts);
byId('product-form').addEventListener('submit', saveProduct);
byId('movement-form').addEventListener('submit', saveMovement);
byId('opname-form').addEventListener('submit', saveOpname);
byId('master-form').addEventListener('submit', saveMaster);
byId('opname-form').elements.product_id.addEventListener('change', updateOpnameSystemStock);
byId('retry-data-load').addEventListener('click', async () => {
  const button = byId('retry-data-load');
  button.disabled = true;
  try {
    await loadData();
  } catch (error) {
    reportDataLoadError(error);
  } finally {
    button.disabled = false;
  }
});
byId('movement-form').elements.movement_type.addEventListener('change', updateMovementFields);
byId('movement-form').elements.source_document_id.addEventListener('change', updateMovementFields);
byId('movement-form').elements.product_id.addEventListener('change', (event) => {
  const product = state.products.find((item) => item.id === event.currentTarget.value);
  if (product?.supplier_id) byId('movement-form').elements.supplier_id.value = product.supplier_id;
  updateMovementFields();
});
byId('stock-card-product').addEventListener('change', (event) => loadStockCard(event.currentTarget.value));
byId('print-stock-card').addEventListener('click', () => {
  if (!byId('stock-card-product').value) return showToast('Pilih barang terlebih dahulu.', true);
  window.print();
});
byId('mobile-menu').addEventListener('click', () => byId('sidebar').classList.toggle('open'));
byId('login-form').addEventListener('submit', signIn);
byId('save-supabase-config').addEventListener('click', saveSupabaseConfig);
byId('year').textContent = new Date().getFullYear();
byId('logout-button').addEventListener('click', signOut);
initialize();
