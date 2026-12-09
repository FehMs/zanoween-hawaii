begin;

create function public.admin_save_participant(
  p_id uuid, p_expected_updated_at timestamptz, p_name text, p_email text, p_phone text,
  p_lot smallint, p_gender text, p_price_cents integer, p_partner_code text,
  p_status text, p_is_test boolean, p_rg_acknowledged boolean
) returns void language plpgsql set search_path = '' as $$
declare
  existing public.orders;
  product public.ticket_products;
  pool public.ticket_lots;
  amount integer;
begin
  if p_id is null or p_status is null or p_status not in ('pending', 'paid', 'refunded')
    or p_is_test is null or p_rg_acknowledged is null
    or (p_price_cents is not null and p_price_cents not between 1 and 10000000) then
    raise exception 'invalid_participant';
  end if;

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
        p_partner_code, p_status, p_is_test, p_rg_acknowledged) then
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

  if not p_is_test and p_status in ('pending', 'paid') and (
    existing.id is null or existing.is_test or existing.status not in ('pending', 'paid') or existing.product_id <> product.id
  ) then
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
        p_status, case when p_status = 'paid' then now() end, p_is_test,
        case when p_rg_acknowledged then now() end, 'manual', null);
  else
    update public.orders set product_id = product.id, full_name = p_name, email = p_email, phone = p_phone,
      price_cents = amount, partner_code = p_partner_code, status = p_status,
      paid_at = case
        when p_status = 'refunded' then paid_at
        when p_status = 'paid' and is_test = p_is_test then coalesce(paid_at, now())
        when p_status = 'paid' then now()
      end,
      is_test = p_is_test,
      rg_acknowledged_at = case when p_rg_acknowledged then coalesce(rg_acknowledged_at, now()) end
      where id = p_id;
  end if;

  if p_status = 'paid' and not p_is_test then
    insert into public.tickets(order_id) values (p_id) on conflict (order_id) do update set revoked_at = null;
  else
    update public.tickets set revoked_at = now() where order_id = p_id and revoked_at is null;
  end if;
end;
$$;

revoke all on function public.admin_save_participant(uuid,timestamptz,text,text,text,smallint,text,integer,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.admin_save_participant(uuid,timestamptz,text,text,text,smallint,text,integer,text,text,boolean,boolean) to service_role;

-- Keep the previous RPC signature available while the admin API is upgraded.
create or replace function public.admin_save_participant(
  p_id uuid, p_expected_updated_at timestamptz, p_name text, p_email text, p_phone text,
  p_lot smallint, p_gender text, p_price_cents integer, p_partner_code text,
  p_paid boolean, p_is_test boolean, p_rg_acknowledged boolean
) returns void language sql set search_path = '' as $$
  select public.admin_save_participant(
    p_id, p_expected_updated_at, p_name, p_email, p_phone, p_lot, p_gender, p_price_cents, p_partner_code,
    case p_paid when true then 'paid' when false then 'pending' end,
    p_is_test, p_rg_acknowledged
  );
$$;

notify pgrst, 'reload schema';
commit;
