begin;

alter table public.orders
  alter column email drop not null,
  alter column rg_acknowledged_at drop not null,
  alter column expires_at drop not null,
  drop constraint orders_payment_provider_check,
  drop constraint orders_check,
  add constraint orders_payment_provider_check check (payment_provider in ('mercado_pago', 'manual')),
  add constraint orders_paid_check check (
    status <> 'paid' or (paid_at is not null and (payment_provider = 'manual' or provider_payment_id is not null))
  ),
  add constraint orders_online_fields_check check (
    payment_provider <> 'mercado_pago' or (email is not null and rg_acknowledged_at is not null and expires_at is not null)
  ),
  add constraint orders_manual_fields_check check (
    payment_provider <> 'manual' or (
      provider_order_id is null and provider_payment_id is null and provider_status is null
      and access_token_hash is null and ip_hash is null and expires_at is null
    )
  );

create function public.admin_save_participant(
  p_id uuid, p_expected_updated_at timestamptz, p_name text, p_email text, p_phone text,
  p_lot smallint, p_gender text, p_price_cents integer, p_partner_code text,
  p_paid boolean, p_is_test boolean, p_rg_acknowledged boolean
) returns void language plpgsql set search_path = '' as $$
declare
  existing public.orders;
  product public.ticket_products;
  pool public.ticket_lots;
  desired_status text;
  amount integer;
begin
  if p_id is null or p_paid is null or p_is_test is null or p_rg_acknowledged is null
    or (p_price_cents is not null and p_price_cents not between 1 and 10000000) then
    raise exception 'invalid_participant';
  end if;

  desired_status := case when p_paid then 'paid' else 'pending' end;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text, 0));
  select * into existing from public.orders where id = p_id for update;
  if (found and existing.payment_provider <> 'manual') or (not found and p_expected_updated_at is not null) then
    raise exception 'manual_participant_not_found';
  end if;

  -- Use the same inventory lock as public reservations and lot edits.
  perform pg_catalog.pg_advisory_xact_lock(20261116);
  select * into pool from public.ticket_lots where lot = p_lot;
  select * into product from public.ticket_products where lot = p_lot and gender = p_gender;
  if not found then raise exception 'invalid_participant'; end if;
  amount := coalesce(p_price_cents, case when existing.product_id = product.id then existing.price_cents end, product.price_cents);

  if existing.id is not null then
    if (existing.full_name, existing.email, existing.phone, existing.product_id, existing.price_cents,
        existing.partner_code, existing.status, existing.is_test, existing.rg_acknowledged_at is not null)
      is not distinct from (p_name, p_email, p_phone, product.id, amount,
        p_partner_code, desired_status, p_is_test, p_rg_acknowledged) then
      return;
    end if;
    if existing.updated_at is distinct from p_expected_updated_at then
      raise exception 'manual_participant_conflict';
    end if;
    if exists (select 1 from public.tickets where order_id = p_id and checked_in_at is not null) then
      raise exception 'manual_participant_checked_in';
    end if;
  end if;

  if p_partner_code is not null and p_partner_code is distinct from existing.partner_code then
    perform 1 from public.partners where code = p_partner_code and active for share;
    if not found then raise exception 'invalid_partner_code'; end if;
  end if;

  if not p_is_test and (existing.id is null or existing.is_test or existing.product_id <> product.id) then
    if pool.capacity is null and product.capacity is null then raise exception 'capacity_missing'; end if;
    if pool.capacity is not null and (select count(*) from public.orders o join public.ticket_products t on t.id = o.product_id
       where t.lot = p_lot and o.id <> p_id and not o.is_test and o.status in ('pending', 'paid')) >= pool.capacity then
      raise exception 'sold_out';
    end if;
    if product.capacity is not null and (select count(*) from public.orders o
       where o.product_id = product.id and o.id <> p_id and not o.is_test and o.status in ('pending', 'paid')) >= product.capacity then
      raise exception 'sold_out';
    end if;
  end if;

  if existing.id is null then
    insert into public.orders(id, product_id, full_name, email, phone, price_cents, partner_code,
        status, paid_at, is_test, rg_acknowledged_at, payment_provider, expires_at)
      values (p_id, product.id, p_name, p_email, p_phone, amount, p_partner_code,
        desired_status, case when p_paid then now() end, p_is_test,
        case when p_rg_acknowledged then now() end, 'manual', null);
  else
    update public.orders set product_id = product.id, full_name = p_name, email = p_email, phone = p_phone,
      price_cents = amount, partner_code = p_partner_code, status = desired_status,
      paid_at = case when p_paid and is_test = p_is_test then coalesce(paid_at, now()) when p_paid then now() end,
      is_test = p_is_test,
      rg_acknowledged_at = case when p_rg_acknowledged then coalesce(rg_acknowledged_at, now()) end
      where id = p_id;
  end if;

  if p_paid and not p_is_test then
    insert into public.tickets(order_id) values (p_id) on conflict (order_id) do update set revoked_at = null;
  else
    update public.tickets set revoked_at = now() where order_id = p_id and revoked_at is null;
  end if;
end;
$$;

revoke all on function public.admin_save_participant(uuid,timestamptz,text,text,text,smallint,text,integer,text,boolean,boolean,boolean) from public, anon, authenticated;
grant execute on function public.admin_save_participant(uuid,timestamptz,text,text,text,smallint,text,integer,text,boolean,boolean,boolean) to service_role;

-- Manual contacts do not count toward checkout attempt limits.
create or replace function public.reserve_checkout(
  p_id uuid, p_access_hash text, p_name text, p_email text, p_phone text,
  p_gender text, p_ip_hash text, p_is_test boolean, p_lot smallint default 1, p_partner_code text default null
) returns jsonb language plpgsql set search_path = '' as $$
declare
  existing public.orders; product public.ticket_products; pool public.ticket_lots;
  reserved bigint; answer public.orders;
begin
  p_partner_code := nullif(upper(btrim(p_partner_code)), '');
  if p_lot is null or p_lot not between 1 and 3 then raise exception 'sales_closed'; end if;
  if char_length(p_access_hash) <> 64 or char_length(p_ip_hash) <> 64
    or char_length(btrim(p_name)) not between 3 and 120
    or char_length(p_email) > 160 or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or coalesce(char_length(p_phone), 0) > 25 or p_gender not in ('mulher','homem') then
    raise exception 'invalid_participant';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text, 0));
  select * into existing from public.orders where id = p_id for update;
  if found then
    if existing.partner_code is distinct from p_partner_code or existing.access_token_hash is distinct from p_access_hash or existing.full_name <> p_name
      or existing.email <> p_email or existing.phone is distinct from p_phone or existing.is_test<>p_is_test
      or not exists(select 1 from public.ticket_products where id=existing.product_id and gender=p_gender and lot=p_lot) then
      raise exception 'request_conflict';
    end if;
    return to_jsonb(existing);
  end if;
  if p_partner_code is not null then
    if p_partner_code !~ '^[A-Z0-9_-]{3,32}$' then raise exception 'invalid_partner_code'; end if;
    perform 1 from public.partners where code=p_partner_code and active for share;
    if not found then raise exception 'invalid_partner_code'; end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261116);
  -- Serialize inventory and throttling across requests, including the two categories.
  select * into pool from public.ticket_lots where lot=p_lot for update;
  select * into product from public.ticket_products where lot=p_lot and gender=p_gender for update;
  if not found or not product.sales_enabled then raise exception 'sales_closed'; end if;
  if pool.capacity is null and product.capacity is null then raise exception 'capacity_missing'; end if;
  if (select count(*) from public.orders where payment_provider = 'mercado_pago' and ip_hash=p_ip_hash and created_at > now()-interval '15 minutes') >= 5
    or (select count(*) from public.orders where payment_provider = 'mercado_pago' and email=p_email and created_at > now()-interval '15 minutes') >= 3 then
    raise exception 'too_many_requests';
  end if;
  if pool.capacity is not null then
    select count(*) into reserved from public.orders o join public.ticket_products t on t.id=o.product_id
      where t.lot=p_lot and o.is_test=p_is_test and o.status in ('pending','paid');
    if reserved >= pool.capacity then raise exception 'sold_out'; end if;
  end if;
  if product.capacity is not null and (select count(*) from public.orders where product_id=product.id and is_test=p_is_test and status in ('pending','paid')) >= product.capacity then
    raise exception 'sold_out';
  end if;
  insert into public.orders(id,product_id,full_name,email,phone,price_cents,rg_acknowledged_at,access_token_hash,ip_hash,is_test,partner_code)
    values(p_id,product.id,p_name,p_email,p_phone,product.price_cents,now(),p_access_hash,p_ip_hash,p_is_test,p_partner_code)
    returning * into answer;
  return to_jsonb(answer);
end;
$$;

notify pgrst, 'reload schema';
commit;
