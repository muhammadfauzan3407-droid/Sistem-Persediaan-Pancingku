create extension if not exists pgcrypto;

drop function if exists public.create_product(jsonb);
drop function if exists public.update_product(uuid, jsonb);
drop function if exists public.delete_product(uuid);
drop function if exists public.record_inventory_movement(jsonb);
drop function if exists public.record_stock_movement(jsonb);
drop function if exists public.update_stock_movement(uuid, jsonb);
drop function if exists public.delete_stock_movement(uuid);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists categories_name_ci_idx on public.categories (lower(name));

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  created_at timestamptz not null default now()
);

create unique index if not exists suppliers_name_ci_idx on public.suppliers (lower(name));

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'staff' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now()
);

insert into public.profiles (id, full_name, role)
select id,
  coalesce(nullif(raw_user_meta_data->>'full_name', ''), email, 'Pengguna'),
  case when lower(email) = 'user1@gmail.com' then 'owner' else 'staff' end
from auth.users
on conflict (id) do nothing;

update public.profiles
set role = 'owner'
where id in (
  select id
  from auth.users
  where lower(email) = 'user1@gmail.com'
);

update public.profiles
set role = 'staff'
where id not in (
  select id
  from auth.users
  where lower(email) = 'user1@gmail.com'
);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), new.email, 'Pengguna'),
    case when lower(new.email) = 'user1@gmail.com' then 'owner' else 'staff' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'owner'
  );
$$;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  name text not null,
  category_id uuid references public.categories(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  unit text not null default 'pcs',
  current_stock integer not null default 0 check (current_stock >= 0),
  min_stock integer not null default 5 check (min_stock >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.products add column if not exists current_stock integer not null default 0;
alter table public.products add column if not exists min_stock integer not null default 5;
alter table public.products add column if not exists updated_at timestamptz not null default now();
alter table public.products drop column if exists cost_price;
alter table public.products drop column if exists selling_price;

create index if not exists products_name_idx on public.products (name);
create index if not exists products_category_id_idx on public.products (category_id);
create index if not exists products_supplier_id_idx on public.products (supplier_id);

create or replace view public.stock_report
with (security_invoker = true)
as
select sku, name, unit, current_stock, min_stock
from public.products;

create table if not exists public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  receipt_date date not null default current_date,
  supplier_id uuid references public.suppliers(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  created_by uuid references public.profiles(id) on delete restrict,
  note text,
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists public.goods_issues (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  issue_date date not null default current_date,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  created_by uuid references public.profiles(id) on delete restrict,
  note text,
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists public.returns (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  return_date date not null default current_date,
  return_type text not null check (return_type in ('PURCHASE_RETURN', 'SALES_RETURN')),
  stock_disposition text not null default 'NOT_APPLICABLE',
  receipt_id uuid references public.goods_receipts(id) on delete restrict,
  issue_id uuid references public.goods_issues(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  created_by uuid references public.profiles(id) on delete restrict,
  note text,
  created_at timestamptz not null default clock_timestamp(),
  constraint returns_source_matches_type_check check (
    (receipt_id is null and issue_id is null)
    or (return_type = 'PURCHASE_RETURN' and receipt_id is not null and issue_id is null)
    or (return_type = 'SALES_RETURN' and issue_id is not null and receipt_id is null)
  )
);

alter table public.returns add column if not exists stock_disposition text;
update public.returns
set stock_disposition = case
  when return_type = 'SALES_RETURN' then 'RESTOCK'
  else 'NOT_APPLICABLE'
end
where stock_disposition is null;
alter table public.returns alter column stock_disposition set default 'NOT_APPLICABLE';
alter table public.returns alter column stock_disposition set not null;
alter table public.returns drop constraint if exists returns_stock_disposition_check;
alter table public.returns
  add constraint returns_stock_disposition_check
  check (
    (return_type = 'PURCHASE_RETURN' and stock_disposition = 'NOT_APPLICABLE')
    or (return_type = 'SALES_RETURN' and stock_disposition in ('RESTOCK', 'QUARANTINE'))
  ) not valid;
alter table public.returns validate constraint returns_stock_disposition_check;

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  movement_type text not null,
  quantity integer not null check (quantity >= 0),
  stock_before integer not null check (stock_before >= 0),
  stock_after integer not null check (stock_after >= 0),
  reference text,
  note text,
  recorded_by text,
  created_by uuid references public.profiles(id) on delete restrict,
  receipt_id uuid unique references public.goods_receipts(id) on delete restrict,
  issue_id uuid unique references public.goods_issues(id) on delete restrict,
  return_id uuid unique references public.returns(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.stock_movements add column if not exists reference text;
alter table public.stock_movements add column if not exists recorded_by text;
alter table public.stock_movements add column if not exists created_by uuid references public.profiles(id) on delete restrict;
alter table public.stock_movements add column if not exists receipt_id uuid unique references public.goods_receipts(id) on delete restrict;
alter table public.stock_movements add column if not exists issue_id uuid unique references public.goods_issues(id) on delete restrict;
alter table public.stock_movements add column if not exists return_id uuid unique references public.returns(id) on delete restrict;
alter table public.stock_movements drop constraint if exists stock_movements_movement_type_check;
alter table public.stock_movements drop constraint if exists stock_movements_product_id_fkey;

update public.stock_movements
set quantity = abs(stock_after - stock_before)
where movement_type = 'ADJUST';

insert into public.goods_receipts (doc_no, receipt_date, product_id, quantity, note, created_at)
select 'MIG-PB-' || left(id::text, 12), created_at::date, product_id, greatest(quantity, 1), note, created_at
from public.stock_movements
where movement_type in ('IN', 'OPENING', 'PURCHASE') and receipt_id is null
on conflict (doc_no) do nothing;

update public.stock_movements
set receipt_id = receipts.id
from public.goods_receipts receipts
where stock_movements.receipt_id is null
  and receipts.doc_no = 'MIG-PB-' || left(stock_movements.id::text, 12)
  and stock_movements.movement_type in ('IN', 'OPENING', 'PURCHASE');

insert into public.goods_issues (doc_no, issue_date, product_id, quantity, note, created_at)
select 'MIG-PJ-' || left(id::text, 12), created_at::date, product_id, greatest(quantity, 1), note, created_at
from public.stock_movements
where movement_type in ('OUT', 'SALE') and issue_id is null
on conflict (doc_no) do nothing;

update public.stock_movements
set issue_id = issues.id
from public.goods_issues issues
where stock_movements.issue_id is null
  and issues.doc_no = 'MIG-PJ-' || left(stock_movements.id::text, 12)
  and stock_movements.movement_type in ('OUT', 'SALE');

insert into public.returns (doc_no, return_date, return_type, product_id, quantity, note, created_at)
select 'MIG-RET-' || left(id::text, 12), created_at::date, movement_type, product_id, greatest(quantity, 1), note, created_at
from public.stock_movements
where movement_type in ('PURCHASE_RETURN', 'SALES_RETURN') and return_id is null
on conflict (doc_no) do nothing;

update public.stock_movements
set return_id = returns.id
from public.returns
where stock_movements.return_id is null
  and returns.doc_no = 'MIG-RET-' || left(stock_movements.id::text, 12)
  and stock_movements.movement_type in ('PURCHASE_RETURN', 'SALES_RETURN');

update public.stock_movements
set movement_type = case
  when movement_type = 'IN' and note = 'Stok awal' then 'OPENING'
  when movement_type = 'IN' then 'PURCHASE'
  when movement_type = 'OUT' then 'SALE'
  when movement_type = 'ADJUST' then 'ADJUSTMENT'
  else movement_type
end;

alter table public.stock_movements
  add constraint stock_movements_movement_type_check
  check (movement_type in ('OPENING', 'PURCHASE', 'SALE', 'PURCHASE_RETURN', 'SALES_RETURN', 'ADJUSTMENT'));
alter table public.stock_movements
  add constraint stock_movements_product_id_fkey
  foreign key (product_id) references public.products(id) on delete restrict;

create index if not exists stock_movements_product_created_idx
  on public.stock_movements (product_id, created_at desc, id desc);

create table if not exists public.stock_opnames (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  movement_id uuid unique references public.stock_movements(id) on delete restrict,
  system_stock integer not null check (system_stock >= 0),
  physical_stock integer not null check (physical_stock >= 0),
  difference integer generated always as (physical_stock - system_stock) stored,
  counted_by uuid references public.profiles(id) on delete restrict,
  recorded_by uuid references public.profiles(id) on delete restrict,
  checked_by uuid references public.profiles(id) on delete restrict,
  counted_by_legacy text,
  recorded_by_legacy text,
  status text,
  checked_at timestamptz,
  approved_at timestamptz,
  approval_note text,
  note text,
  created_at timestamptz not null default clock_timestamp()
);

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stock_opnames'
      and column_name = 'counted_by' and data_type <> 'uuid'
  ) then
    alter table public.stock_opnames rename column counted_by to counted_by_legacy;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stock_opnames'
      and column_name = 'recorded_by' and data_type <> 'uuid'
  ) then
    alter table public.stock_opnames rename column recorded_by to recorded_by_legacy;
  end if;
end;
$$;

alter table public.stock_opnames alter column movement_id drop not null;
alter table public.stock_opnames add column if not exists doc_no text;
alter table public.stock_opnames add column if not exists created_by uuid references public.profiles(id) on delete restrict;
alter table public.stock_opnames add column if not exists counted_by uuid references public.profiles(id) on delete restrict;
alter table public.stock_opnames add column if not exists recorded_by uuid references public.profiles(id) on delete restrict;
alter table public.stock_opnames add column if not exists checked_by uuid references public.profiles(id) on delete restrict;
alter table public.stock_opnames add column if not exists counted_by_legacy text;
alter table public.stock_opnames add column if not exists recorded_by_legacy text;
alter table public.stock_opnames alter column counted_by_legacy drop not null;
alter table public.stock_opnames alter column recorded_by_legacy drop not null;
alter table public.stock_opnames add column if not exists status text;
alter table public.stock_opnames add column if not exists checked_at timestamptz;
alter table public.stock_opnames add column if not exists approved_at timestamptz;
alter table public.stock_opnames add column if not exists approval_note text;
alter table public.stock_opnames add column if not exists created_at timestamptz not null default clock_timestamp();
update public.stock_opnames opname
set recorded_by = users.id
from auth.users users
where opname.recorded_by is null
  and opname.recorded_by_legacy is not null
  and lower(users.email) = lower(opname.recorded_by_legacy);
with unique_profiles as (
  select id, lower(full_name) as normalized_name, count(*) over (partition by lower(full_name)) as name_count
  from public.profiles
)
update public.stock_opnames opname
set counted_by = profile.id
from unique_profiles profile
where opname.counted_by is null
  and opname.counted_by_legacy is not null
  and profile.name_count = 1
  and profile.normalized_name = lower(opname.counted_by_legacy);
update public.stock_opnames set status = 'APPROVED' where status is null;
alter table public.stock_opnames alter column status set default 'PENDING_APPROVAL';
alter table public.stock_opnames alter column status set not null;
alter table public.stock_opnames drop constraint if exists stock_opnames_status_check;
alter table public.stock_opnames
  add constraint stock_opnames_status_check
  check (status in ('DRAFT', 'IN_PROGRESS', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'));
create unique index if not exists stock_opnames_doc_no_idx on public.stock_opnames (doc_no) where doc_no is not null;
update public.stock_opnames set doc_no = 'OP-' || left(id::text, 12) where doc_no is null;

insert into public.stock_opnames (
  product_id, movement_id, system_stock, physical_stock, counted_by_legacy, recorded_by_legacy,
  created_by, status, approval_note, note, doc_no, created_at
)
select movement.product_id, movement.id, movement.stock_before, movement.stock_after,
  'Data opname lama', coalesce(movement.recorded_by, 'Data lama'), movement.created_by, 'APPROVED',
  'Riwayat lama: saldo telah disesuaikan sebelum alur persetujuan diterapkan.', movement.note,
  'MIG-OP-' || left(movement.id::text, 12), movement.created_at
from public.stock_movements movement
where movement.movement_type = 'ADJUSTMENT'
  and not exists (select 1 from public.stock_opnames opname where opname.movement_id = movement.id)
on conflict (movement_id) do nothing;

alter table public.stock_movements drop constraint if exists stock_movements_single_source_check;
alter table public.stock_movements
  add constraint stock_movements_single_source_check
  check (
    (movement_type = 'ADJUSTMENT' and num_nonnulls(receipt_id, issue_id, return_id) = 0)
    or (movement_type in ('OPENING', 'PURCHASE') and num_nonnulls(receipt_id, issue_id, return_id) = 1 and receipt_id is not null)
    or (movement_type = 'SALE' and num_nonnulls(receipt_id, issue_id, return_id) = 1 and issue_id is not null)
    or (movement_type in ('PURCHASE_RETURN', 'SALES_RETURN') and num_nonnulls(receipt_id, issue_id, return_id) = 1 and return_id is not null)
  ) not valid;
alter table public.stock_movements validate constraint stock_movements_single_source_check;

alter table public.stock_opnames drop constraint if exists stock_opnames_movement_id_fkey;
alter table public.stock_opnames
  add constraint stock_opnames_movement_id_fkey
  foreign key (movement_id) references public.stock_movements(id) on delete restrict;
alter table public.stock_opnames drop constraint if exists stock_opnames_counted_by_fkey;
alter table public.stock_opnames
  add constraint stock_opnames_counted_by_fkey
  foreign key (counted_by) references public.profiles(id) on delete restrict;
alter table public.stock_opnames drop constraint if exists stock_opnames_recorded_by_fkey;
alter table public.stock_opnames
  add constraint stock_opnames_recorded_by_fkey
  foreign key (recorded_by) references public.profiles(id) on delete restrict;
alter table public.stock_opnames drop constraint if exists stock_opnames_checked_by_fkey;
alter table public.stock_opnames
  add constraint stock_opnames_checked_by_fkey
  foreign key (checked_by) references public.profiles(id) on delete restrict;
create index if not exists stock_opnames_product_created_idx
  on public.stock_opnames (product_id, created_at desc);

create or replace function public.create_product(product_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  new_product public.products;
  category_value text := nullif(btrim(product_data->>'category_name'), '');
  supplier_value text := nullif(btrim(product_data->>'supplier_name'), '');
  category_key uuid;
  supplier_key uuid;
  minimum_stock integer := coalesce((product_data->>'min_stock')::integer, 5);
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Hanya pemilik/pengelola yang dapat menambah barang.' using errcode = '42501';
  end if;
  if nullif(btrim(product_data->>'sku'), '') is null or nullif(btrim(product_data->>'name'), '') is null then
    raise exception 'Kode dan nama barang wajib diisi.' using errcode = '22023';
  end if;
  if minimum_stock < 0 then
    raise exception 'Batas minimum stok tidak boleh negatif.' using errcode = '22023';
  end if;

  if category_value is not null then
    insert into public.categories (name) values (category_value)
    on conflict (lower(name)) do update set name = excluded.name
    returning id into category_key;
  end if;

  if supplier_value is not null then
    insert into public.suppliers (name) values (supplier_value)
    on conflict (lower(name)) do update set name = excluded.name
    returning id into supplier_key;
  end if;

  insert into public.products (sku, name, category_id, supplier_id, unit, current_stock, min_stock)
  values (
    upper(btrim(product_data->>'sku')),
    btrim(product_data->>'name'),
    category_key,
    supplier_key,
    coalesce(nullif(btrim(product_data->>'unit'), ''), 'pcs'),
    0,
    minimum_stock
  )
  returning * into new_product;

  return to_jsonb(new_product);
end;
$$;

create or replace function public.update_product(product_id uuid, product_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  product_row public.products;
  category_value text := nullif(btrim(product_data->>'category_name'), '');
  supplier_value text := nullif(btrim(product_data->>'supplier_name'), '');
  category_key uuid;
  supplier_key uuid;
  minimum_stock integer := coalesce((product_data->>'min_stock')::integer, 5);
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Hanya pemilik/pengelola yang dapat mengubah barang.' using errcode = '42501';
  end if;
  if nullif(btrim(product_data->>'sku'), '') is null or nullif(btrim(product_data->>'name'), '') is null then
    raise exception 'Kode dan nama barang wajib diisi.' using errcode = '22023';
  end if;
  if minimum_stock < 0 then
    raise exception 'Batas minimum stok tidak boleh negatif.' using errcode = '22023';
  end if;

  select * into product_row from public.products where id = product_id for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if category_value is not null then
    insert into public.categories (name) values (category_value)
    on conflict (lower(name)) do update set name = excluded.name
    returning id into category_key;
  end if;
  if supplier_value is not null then
    insert into public.suppliers (name) values (supplier_value)
    on conflict (lower(name)) do update set name = excluded.name
    returning id into supplier_key;
  end if;

  update public.products set
    sku = upper(btrim(product_data->>'sku')),
    name = btrim(product_data->>'name'),
    category_id = category_key,
    supplier_id = supplier_key,
    unit = coalesce(nullif(btrim(product_data->>'unit'), ''), 'pcs'),
    min_stock = minimum_stock,
    updated_at = now()
  where id = product_row.id
  returning * into product_row;

  return to_jsonb(product_row);
end;
$$;

create or replace function public.delete_product(product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Hanya pemilik/pengelola yang dapat menghapus barang.' using errcode = '42501';
  end if;
  delete from public.products where id = product_id returning id into deleted_id;
  if deleted_id is null then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'product_id', deleted_id);
end;
$$;

create or replace function public.record_inventory_document(movement_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  product_row public.products;
  movement_row public.stock_movements;
  movement_kind text := upper(coalesce(movement_data->>'movement_type', ''));
  movement_quantity integer := (movement_data->>'quantity')::integer;
  return_disposition text := upper(coalesce(nullif(movement_data->>'stock_disposition', ''), ''));
  document_id uuid := gen_random_uuid();
  document_no text;
  source_document_id uuid := nullif(movement_data->>'source_document_id', '')::uuid;
  supplier_key uuid := nullif(movement_data->>'supplier_id', '')::uuid;
  receipt_key uuid;
  issue_key uuid;
  return_key uuid;
  source_product_id uuid;
  source_quantity integer;
  returned_quantity integer;
  next_stock integer;
  recorder_id uuid := auth.uid();
  recorder_name text := coalesce(nullif(auth.jwt()->>'email', ''), 'Pengguna terautentikasi');
begin
  if movement_kind not in ('PURCHASE', 'SALE', 'PURCHASE_RETURN', 'SALES_RETURN')
    or movement_quantity is null or movement_quantity <= 0 then
    raise exception 'Jenis aktivitas dan jumlah barang tidak valid.' using errcode = '22023';
  end if;

  if recorder_id is null then
    raise exception 'Pengguna harus login untuk mencatat aktivitas.' using errcode = '42501';
  end if;
  insert into public.profiles (id, full_name, role)
  values (recorder_id, recorder_name, 'staff')
  on conflict (id) do nothing;

  select * into product_row from public.products
  where id = (movement_data->>'product_id')::uuid
  for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if movement_kind = 'SALES_RETURN' and return_disposition not in ('RESTOCK', 'QUARANTINE') then
    raise exception 'Pilih kondisi retur penjualan: layak masuk stok atau rusak/karantina.' using errcode = '22023';
  end if;
  if movement_kind <> 'SALES_RETURN' then
    return_disposition := 'NOT_APPLICABLE';
  end if;

  next_stock := case
    when movement_kind = 'PURCHASE' then product_row.current_stock + movement_quantity
    when movement_kind = 'SALES_RETURN' and return_disposition = 'RESTOCK' then product_row.current_stock + movement_quantity
    when movement_kind in ('SALE', 'PURCHASE_RETURN') then product_row.current_stock - movement_quantity
    else product_row.current_stock
  end;
  if next_stock < 0 then
    raise exception 'Stok tidak mencukupi. Saldo tersedia: %.', product_row.current_stock using errcode = '22023';
  end if;

  document_no := coalesce(
    nullif(btrim(movement_data->>'reference'), ''),
    case movement_kind
      when 'PURCHASE' then 'PB-'
      when 'SALE' then 'PJ-'
      when 'PURCHASE_RETURN' then 'RBP-'
      else 'RJP-'
    end || upper(left(replace(document_id::text, '-', ''), 10))
  );

  if movement_kind = 'PURCHASE' then
    supplier_key := coalesce(supplier_key, product_row.supplier_id);
    if supplier_key is not null and not exists (select 1 from public.suppliers where id = supplier_key) then
      raise exception 'Pemasok tidak ditemukan.' using errcode = 'P0002';
    end if;
    insert into public.goods_receipts (id, doc_no, supplier_id, product_id, quantity, created_by, note)
    values (document_id, document_no, supplier_key, product_row.id, movement_quantity, recorder_id, nullif(btrim(movement_data->>'note'), ''));
    receipt_key := document_id;
  elsif movement_kind = 'SALE' then
    insert into public.goods_issues (id, doc_no, product_id, quantity, created_by, note)
    values (document_id, document_no, product_row.id, movement_quantity, recorder_id, nullif(btrim(movement_data->>'note'), ''));
    issue_key := document_id;
  else
    if source_document_id is null then
      raise exception 'Pilih dokumen penerimaan/pengeluaran asal untuk retur.' using errcode = '22023';
    end if;
    if movement_kind = 'PURCHASE_RETURN' then
      select product_id, quantity into source_product_id, source_quantity
      from public.goods_receipts where id = source_document_id for update;
      if not found then
        raise exception 'Dokumen penerimaan asal tidak ditemukan.' using errcode = 'P0002';
      end if;
      if source_product_id <> product_row.id then
        raise exception 'Barang retur harus sama dengan barang pada penerimaan asal.' using errcode = '22023';
      end if;
      select coalesce(sum(quantity), 0) into returned_quantity
      from public.returns where receipt_id = source_document_id;
      if returned_quantity + movement_quantity > source_quantity then
        raise exception 'Jumlah retur melebihi jumlah pada dokumen penerimaan asal.' using errcode = '22023';
      end if;
    else
      select product_id, quantity into source_product_id, source_quantity
      from public.goods_issues where id = source_document_id for update;
      if not found then
        raise exception 'Dokumen pengeluaran asal tidak ditemukan.' using errcode = 'P0002';
      end if;
      if source_product_id <> product_row.id then
        raise exception 'Barang retur harus sama dengan barang pada pengeluaran asal.' using errcode = '22023';
      end if;
      select coalesce(sum(quantity), 0) into returned_quantity
      from public.returns where issue_id = source_document_id;
      if returned_quantity + movement_quantity > source_quantity then
        raise exception 'Jumlah retur melebihi jumlah pada dokumen pengeluaran asal.' using errcode = '22023';
      end if;
    end if;
    insert into public.returns (
      id, doc_no, return_type, stock_disposition, receipt_id, issue_id, product_id, quantity, created_by, note
    ) values (
      document_id,
      document_no,
      movement_kind,
      return_disposition,
      case when movement_kind = 'PURCHASE_RETURN' then source_document_id end,
      case when movement_kind = 'SALES_RETURN' then source_document_id end,
      product_row.id,
      movement_quantity,
      recorder_id,
      nullif(btrim(movement_data->>'note'), '')
    );
    return_key := document_id;
  end if;

  update public.products set current_stock = next_stock, updated_at = now() where id = product_row.id;
  insert into public.stock_movements (
    product_id, movement_type, quantity, stock_before, stock_after, reference, note, recorded_by,
    created_by, receipt_id, issue_id, return_id
  ) values (
    product_row.id,
    movement_kind,
    movement_quantity,
    product_row.current_stock,
    next_stock,
    document_no,
    nullif(btrim(movement_data->>'note'), ''),
    recorder_name,
    recorder_id,
    receipt_key,
    issue_key,
    return_key
  ) returning * into movement_row;

  return to_jsonb(movement_row);
end;
$$;

create or replace function public.record_stock_opname(opname_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  product_row public.products;
  opname_row public.stock_opnames;
  opname_key uuid := gen_random_uuid();
  physical_count integer := (opname_data->>'physical_stock')::integer;
  count_operator uuid := nullif(opname_data->>'counted_by', '')::uuid;
  recorder text := coalesce(nullif(auth.jwt()->>'email', ''), 'Pengguna terautentikasi');
begin
  if physical_count is null or physical_count < 0 or count_operator is null then
    raise exception 'Jumlah stok fisik dan petugas penghitung wajib dipilih.' using errcode = '22023';
  end if;
  if auth.uid() is null then
    raise exception 'Pengguna harus login untuk mencatat stok opname.' using errcode = '42501';
  end if;
  insert into public.profiles (id, full_name, role)
  values (auth.uid(), recorder, 'staff')
  on conflict (id) do nothing;

  select * into product_row from public.products
  where id = (opname_data->>'product_id')::uuid
  for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.profiles where id = count_operator) then
    raise exception 'Profil petugas penghitung tidak ditemukan.' using errcode = 'P0002';
  end if;

  insert into public.stock_opnames (
    id, product_id, system_stock, physical_stock, counted_by, recorded_by, created_by, status, note, doc_no
  ) values (
    opname_key,
    product_row.id,
    product_row.current_stock,
    physical_count,
    count_operator,
    auth.uid(),
    auth.uid(),
    'PENDING_APPROVAL',
    nullif(btrim(opname_data->>'note'), ''),
    coalesce(nullif(btrim(opname_data->>'reference'), ''), 'OP-' || upper(left(replace(opname_key::text, '-', ''), 10)))
  ) returning * into opname_row;

  return to_jsonb(opname_row);
end;
$$;

create or replace function public.approve_stock_opname(opname_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  opname_row public.stock_opnames;
  product_row public.products;
  movement_row public.stock_movements;
  reviewer_id uuid := auth.uid();
  reviewer_name text := coalesce(nullif(auth.jwt()->>'email', ''), 'Pengguna terautentikasi');
begin
  if reviewer_id is null then
    raise exception 'Pengguna harus login untuk menyetujui stok opname.' using errcode = '42501';
  end if;
  insert into public.profiles (id, full_name, role)
  values (reviewer_id, reviewer_name, 'staff')
  on conflict (id) do nothing;

  select * into opname_row
  from public.stock_opnames
  where id = opname_id
  for update;
  if not found then
    raise exception 'Stok opname tidak ditemukan.' using errcode = 'P0002';
  end if;
  if opname_row.status <> 'PENDING_APPROVAL' then
    raise exception 'Hanya stok opname yang menunggu persetujuan yang dapat disetujui.' using errcode = '22023';
  end if;
  if opname_row.recorded_by = reviewer_id then
    raise exception 'Pencatat tidak dapat menyetujui stok opname yang dicatatnya sendiri.' using errcode = '42501';
  end if;

  select * into product_row
  from public.products
  where id = opname_row.product_id
  for update;
  if not found then
    raise exception 'Barang pada stok opname tidak ditemukan.' using errcode = 'P0002';
  end if;
  if product_row.current_stock <> opname_row.system_stock then
    raise exception 'Saldo barang berubah sejak opname dicatat. Tolak opname ini dan lakukan penghitungan ulang.' using errcode = '22023';
  end if;

  update public.products
  set current_stock = opname_row.physical_stock, updated_at = now()
  where id = product_row.id;

  insert into public.stock_movements (
    product_id, movement_type, quantity, stock_before, stock_after, reference, note, recorded_by, created_by
  ) values (
    opname_row.product_id,
    'ADJUSTMENT',
    abs(opname_row.physical_stock - opname_row.system_stock),
    opname_row.system_stock,
    opname_row.physical_stock,
    opname_row.doc_no,
    opname_row.note,
    reviewer_name,
    reviewer_id
  ) returning * into movement_row;

  update public.stock_opnames
  set movement_id = movement_row.id,
      checked_by = reviewer_id,
      status = 'APPROVED',
      checked_at = clock_timestamp(),
      approved_at = clock_timestamp()
  where id = opname_row.id
  returning * into opname_row;

  return to_jsonb(opname_row);
end;
$$;

create or replace function public.reject_stock_opname(opname_id uuid, rejection_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  opname_row public.stock_opnames;
  reviewer_id uuid := auth.uid();
  reviewer_name text := coalesce(nullif(auth.jwt()->>'email', ''), 'Pengguna terautentikasi');
  reason text := nullif(btrim(rejection_reason), '');
begin
  if reviewer_id is null then
    raise exception 'Pengguna harus login untuk menolak stok opname.' using errcode = '42501';
  end if;
  if reason is null then
    raise exception 'Alasan penolakan wajib diisi.' using errcode = '22023';
  end if;
  insert into public.profiles (id, full_name, role)
  values (reviewer_id, reviewer_name, 'staff')
  on conflict (id) do nothing;

  select * into opname_row
  from public.stock_opnames
  where id = opname_id
  for update;
  if not found then
    raise exception 'Stok opname tidak ditemukan.' using errcode = 'P0002';
  end if;
  if opname_row.status <> 'PENDING_APPROVAL' then
    raise exception 'Hanya stok opname yang menunggu persetujuan yang dapat ditolak.' using errcode = '22023';
  end if;
  if opname_row.recorded_by = reviewer_id then
    raise exception 'Pencatat tidak dapat menolak stok opname yang dicatatnya sendiri.' using errcode = '42501';
  end if;

  update public.stock_opnames
  set checked_by = reviewer_id,
      status = 'REJECTED',
      checked_at = clock_timestamp(),
      approval_note = reason
  where id = opname_row.id
  returning * into opname_row;

  return to_jsonb(opname_row);
end;
$$;

drop function if exists public.record_stock_movement(jsonb);
drop function if exists public.update_stock_movement(uuid, jsonb);
drop function if exists public.delete_stock_movement(uuid);

alter table public.categories enable row level security;
alter table public.suppliers enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.goods_receipts enable row level security;
alter table public.goods_issues enable row level security;
alter table public.returns enable row level security;
alter table public.stock_movements enable row level security;
alter table public.stock_opnames enable row level security;

revoke all on schema public from anon;
revoke all on public.categories, public.suppliers, public.profiles, public.products, public.goods_receipts,
  public.goods_issues, public.returns, public.stock_movements, public.stock_opnames from anon;
grant usage on schema public to authenticated, service_role;
grant select on public.categories, public.suppliers, public.profiles, public.products, public.goods_receipts,
  public.goods_issues, public.returns, public.stock_movements, public.stock_opnames to authenticated;
revoke all on public.stock_report from anon;
grant select on public.stock_report to authenticated, service_role;
grant insert, update, delete on public.categories, public.suppliers to authenticated;
grant usage on schema public to service_role;
grant all on public.categories, public.suppliers, public.profiles, public.products, public.goods_receipts,
  public.goods_issues, public.returns, public.stock_movements, public.stock_opnames to service_role;

drop policy if exists categories_authenticated_access on public.categories;
create policy categories_authenticated_access on public.categories
  for select to authenticated using (true);
drop policy if exists categories_owner_manage on public.categories;
create policy categories_owner_manage on public.categories
  for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists suppliers_authenticated_access on public.suppliers;
create policy suppliers_authenticated_access on public.suppliers
  for select to authenticated using (true);
drop policy if exists suppliers_owner_manage on public.suppliers;
create policy suppliers_owner_manage on public.suppliers
  for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists profiles_authenticated_access on public.profiles;
create policy profiles_authenticated_access on public.profiles
  for select to authenticated using (true);
drop policy if exists products_authenticated_access on public.products;
create policy products_authenticated_access on public.products
  for select to authenticated using (true);
drop policy if exists goods_receipts_authenticated_access on public.goods_receipts;
create policy goods_receipts_authenticated_access on public.goods_receipts
  for select to authenticated using (true);
drop policy if exists goods_issues_authenticated_access on public.goods_issues;
create policy goods_issues_authenticated_access on public.goods_issues
  for select to authenticated using (true);
drop policy if exists returns_authenticated_access on public.returns;
create policy returns_authenticated_access on public.returns
  for select to authenticated using (true);
drop policy if exists stock_movements_authenticated_access on public.stock_movements;
create policy stock_movements_authenticated_access on public.stock_movements
  for select to authenticated using (true);
drop policy if exists stock_opnames_authenticated_access on public.stock_opnames;
create policy stock_opnames_authenticated_access on public.stock_opnames
  for select to authenticated using (true);

revoke all on function public.create_product(jsonb) from public, anon;
revoke all on function public.update_product(uuid, jsonb) from public, anon;
revoke all on function public.delete_product(uuid) from public, anon;
revoke all on function public.record_inventory_document(jsonb) from public, anon;
revoke all on function public.record_stock_opname(jsonb) from public, anon;
revoke all on function public.approve_stock_opname(uuid) from public, anon;
revoke all on function public.reject_stock_opname(uuid, text) from public, anon;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated, service_role;
grant execute on function public.create_product(jsonb) to authenticated, service_role;
grant execute on function public.update_product(uuid, jsonb) to authenticated, service_role;
grant execute on function public.delete_product(uuid) to authenticated, service_role;
grant execute on function public.record_inventory_document(jsonb) to authenticated, service_role;
grant execute on function public.record_stock_opname(jsonb) to authenticated, service_role;
grant execute on function public.approve_stock_opname(uuid) to authenticated, service_role;
grant execute on function public.reject_stock_opname(uuid, text) to authenticated, service_role;
