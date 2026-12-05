const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://jgozamfkazsgcuoihael.supabase.co').replace(/\/$/, '');
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_G1UqqY5wrcHQyA0Eur1yvQ_To_yqsj';
const FRONTEND_DIR = path.resolve(__dirname, '..', 'frontend');
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

async function supabase(pathname, accessToken, options = {}) {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const error = new Error('Supabase belum dikonfigurasi.');
    error.status = 503;
    throw error;
  }

  const { 'x-supabase-publishable-key': clientKey, ...extraHeaders } = options.headers || {};
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    ...options,
    headers: {
      apikey: clientKey || SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      const error = new Error('Respons database tidak dapat dibaca.');
      error.status = 502;
      throw error;
    }
  }
  if (!response.ok) {
    const error = new Error(payload?.message || 'Permintaan ke Supabase gagal.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function routeApi(request, response, url) {
  const method = request.method;
  const pathname = url.pathname;

  if (pathname === '/api/status' && method === 'GET') {
    return sendJson(response, 200, { connected: Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY) });
  }
  if (pathname === '/api/auth/config' && method === 'GET') {
    return sendJson(response, 200, { url: SUPABASE_URL, publishableKey: SUPABASE_PUBLISHABLE_KEY });
  }

  const accessToken = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return sendJson(response, 401, { message: 'Silakan login untuk mengakses data persediaan.' });
  const clientKey = request.headers['x-supabase-publishable-key'];
  const db = (resource, options = {}) => supabase(resource, accessToken, {
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(clientKey ? { 'x-supabase-publishable-key': clientKey } : {}),
    },
  });

  if (pathname === '/api/dashboard' && method === 'GET') {
    const [products, movements] = await Promise.all([
      db('products?select=id,sku,name,unit,current_stock,min_stock,supplier_id,category:categories(name),supplier:suppliers(name)&order=current_stock.asc'),
      db('stock_movements?select=id,product_id,movement_type,quantity,stock_before,stock_after,reference,note,recorded_by,created_at,product:products(name,sku,unit),return_info:returns!stock_movements_return_id_fkey(stock_disposition)&order=created_at.desc,id.desc&limit=8'),
    ]);
    return sendJson(response, 200, {
      products,
      movements,
      stats: {
        productCount: products.length,
        totalUnits: products.reduce((sum, product) => sum + Number(product.current_stock), 0),
        lowStockCount: products.filter((product) => Number(product.current_stock) <= Number(product.min_stock)).length,
      },
    });
  }

  if (pathname === '/api/products' && method === 'GET') {
    const search = url.searchParams.get('search');
    const filter = search ? `&or=(name.ilike.*${encodeURIComponent(search)}*,sku.ilike.*${encodeURIComponent(search)}*)` : '';
    return sendJson(response, 200, await db(`products?select=*,category:categories(id,name),supplier:suppliers(id,name)&order=name.asc${filter}`));
  }
  if (pathname === '/api/stock-report' && method === 'GET') {
    return sendJson(response, 200, await db('stock_report?select=sku,name,unit,current_stock,min_stock&order=sku.asc'));
  }
  if (pathname === '/api/products' && method === 'POST') {
    const created = await db('rpc/create_product', {
      method: 'POST',
      body: JSON.stringify({ product_data: await readJson(request) }),
    });
    return sendJson(response, 201, created);
  }

  const productMatch = pathname.match(/^\/api\/products\/([0-9a-f-]+)$/i);
  if (productMatch && method === 'PATCH') {
    const updated = await db('rpc/update_product', {
      method: 'POST',
      body: JSON.stringify({ product_id: productMatch[1], product_data: await readJson(request) }),
    });
    return sendJson(response, 200, updated);
  }
  if (productMatch && method === 'DELETE') {
    const result = await db('rpc/delete_product', {
      method: 'POST',
      body: JSON.stringify({ product_id: productMatch[1] }),
    });
    return sendJson(response, 200, result);
  }

  if (pathname === '/api/movements' && method === 'GET') {
    const movements = await db('stock_movements?select=*,product:products(id,name,sku,unit),return_info:returns!stock_movements_return_id_fkey(stock_disposition)&order=created_at.desc,id.desc&limit=500');
    return sendJson(response, 200, movements);
  }
  if (pathname === '/api/movements' && method === 'POST') {
    const created = await db('rpc/record_inventory_document', {
      method: 'POST',
      body: JSON.stringify({ movement_data: await readJson(request) }),
    });
    return sendJson(response, 201, created);
  }

  if (pathname === '/api/goods-receipts' && method === 'GET') {
    return sendJson(response, 200, await db('goods_receipts?select=id,doc_no,receipt_date,product_id,quantity&order=created_at.desc&limit=500'));
  }
  if (pathname === '/api/goods-issues' && method === 'GET') {
    return sendJson(response, 200, await db('goods_issues?select=id,doc_no,issue_date,product_id,quantity&order=created_at.desc&limit=500'));
  }
  if (pathname === '/api/returns' && method === 'GET') {
    return sendJson(response, 200, await db('returns?select=id,receipt_id,issue_id,quantity,return_type,stock_disposition&order=created_at.desc&limit=1000'));
  }

  if (pathname === '/api/opnames' && method === 'GET') {
    const opnames = await db('stock_opnames?select=*,product:products(id,name,sku,unit),counter:profiles!stock_opnames_counted_by_fkey(full_name),recorder:profiles!stock_opnames_recorded_by_fkey(full_name),checker:profiles!stock_opnames_checked_by_fkey(full_name)&order=created_at.desc,id.desc&limit=500');
    return sendJson(response, 200, opnames);
  }
  if (pathname === '/api/opnames' && method === 'POST') {
    const created = await db('rpc/record_stock_opname', {
      method: 'POST',
      body: JSON.stringify({ opname_data: await readJson(request) }),
    });
    return sendJson(response, 201, created);
  }
  const opnameActionMatch = pathname.match(/^\/api\/opnames\/([0-9a-f-]{36})\/(approve|reject)$/i);
  if (opnameActionMatch && method === 'POST') {
    const [, opnameId, action] = opnameActionMatch;
    const body = await readJson(request);
    const result = await db(`rpc/${action.toLowerCase()}_stock_opname`, {
      method: 'POST',
      body: JSON.stringify(action.toLowerCase() === 'approve'
        ? { opname_id: opnameId }
        : { opname_id: opnameId, rejection_reason: body.rejection_reason }),
    });
    return sendJson(response, 200, result);
  }

  if (pathname === '/api/profiles' && method === 'GET') {
    return sendJson(response, 200, await db('profiles?select=id,full_name,role&order=full_name.asc'));
  }

  if (pathname === '/api/stock-card' && method === 'GET') {
    const productId = url.searchParams.get('product_id');
    if (!productId || !/^[0-9a-f-]{36}$/i.test(productId)) {
      return sendJson(response, 400, { message: 'Pilih barang yang valid untuk melihat kartu gudang.' });
    }
    const movements = await db(
      `stock_movements?select=*,opname:stock_opnames(counted_by,system_stock,physical_stock,difference),return_info:returns!stock_movements_return_id_fkey(stock_disposition)&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc,id.asc`
    );
    return sendJson(response, 200, movements);
  }

  const masterMatch = pathname.match(/^\/api\/(categories|suppliers)(?:\/([0-9a-f-]+))?$/i);
  if (masterMatch) {
    const table = masterMatch[1];
    const id = masterMatch[2];
    if (!id && method === 'GET') {
      return sendJson(response, 200, await db(`${table}?select=*&order=name.asc`));
    }
    if (!id && method === 'POST') {
      const rows = await db(table, {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(await readJson(request)),
      });
      return sendJson(response, 201, rows[0]);
    }
    if (id && method === 'PATCH') {
      const rows = await db(`${table}?id=eq.${id}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(await readJson(request)),
      });
      if (!rows.length) return sendJson(response, 404, { message: 'Data tidak ditemukan.' });
      return sendJson(response, 200, rows[0]);
    }
    if (id && method === 'DELETE') {
      await db(`${table}?id=eq.${id}`, { method: 'DELETE' });
      return sendJson(response, 200, { ok: true });
    }
  }

  return sendJson(response, 404, { message: 'Rute tidak ditemukan.' });
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    try {
      await routeApi(request, response, url);
    } catch (error) {
      sendJson(response, error.status || 500, { message: error.message || 'Terjadi kesalahan pada server.' });
    }
    return;
  }

  let requestedPath;
  try {
    requestedPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  } catch {
    response.writeHead(400);
    return response.end('Alamat file tidak valid.');
  }
  const filePath = path.resolve(FRONTEND_DIR, `.${requestedPath}`);
  if (!filePath.startsWith(FRONTEND_DIR + path.sep) && filePath !== path.join(FRONTEND_DIR, 'index.html')) {
    response.writeHead(403);
    return response.end('Forbidden');
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404);
      return response.end('File tidak ditemukan.');
    }
    response.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream' });
    response.end(content);
  });
});

server.listen(PORT, () => {
  console.log(`Pancingku berjalan di http://localhost:${PORT}`);
});
