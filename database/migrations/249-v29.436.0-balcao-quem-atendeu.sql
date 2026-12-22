-- v29.436.0 (Juliano, 22/12/2026): o Balcão passa a dizer quem atendeu, para contar no fechamento do parceiro.
-- Sem p_professional_id (tela antiga em cache), segue a escala do horário (trg_bookings_professional_default).
-- drop + create porque parâmetro novo criaria uma segunda função com o mesmo nome (chamada ambígua).
drop function if exists public.admin_register_walkin_visit(text,text,text,numeric,integer,date,time without time zone,text,text,jsonb,numeric);
create function public.admin_register_walkin_visit(
  p_customer_name text, p_customer_phone text, p_service_name text, p_service_price numeric, p_duration_minutes integer,
  p_booking_date date, p_start_time time without time zone, p_payment_method text, p_notes text default null,
  p_selected_products jsonb default '[]'::jsonb, p_tip_amount numeric default 0, p_professional_id uuid default null)
returns table(booking_id uuid, is_new_customer boolean)
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_id uuid;
  v_phone text := regexp_replace(p_customer_phone, '\D', '', 'g');
  v_is_new boolean;
  v_products_price numeric;
  v_tip numeric := nullif(round(greatest(coalesce(p_tip_amount, 0), 0), 2), 0);
begin
  if not public.is_admin() then raise exception 'Acesso não autorizado.'; end if;
  if trim(coalesce(p_customer_name,'')) = '' then raise exception 'Informe o nome do cliente.'; end if;
  if v_phone !~ '^[0-9]{10,13}$' then raise exception 'Telefone inválido.'; end if;
  if p_payment_method not in ('pix','debito','credito','dinheiro','fidelidade') then
    raise exception 'Forma de pagamento inválida.';
  end if;
  if p_professional_id is not null and not exists (
    select 1 from public.professionals p where p.id = p_professional_id and p.status = 'ativo'
  ) then
    raise exception 'Barbeiro não encontrado ou inativo.';
  end if;

  select coalesce(sum((x->>'price')::numeric),0) into v_products_price
  from jsonb_array_elements(coalesce(p_selected_products,'[]'::jsonb)) x;

  select not exists(
    select 1 from public.customer_profiles c
    where public.phone_match_key(c.phone) = public.phone_match_key(v_phone)
  ) into v_is_new;

  if v_is_new then
    insert into public.customer_profiles(name, phone)
    values (trim(p_customer_name), v_phone);
  end if;

  insert into public.bookings(
    customer_name, customer_phone, service_name, service_price, duration_minutes,
    booking_date, start_time, notes, status, payment_method, channel,
    selected_products, products_price, loyalty_discount, loyalty_free_service, tip_amount, professional_id
  ) values (
    trim(p_customer_name), v_phone, p_service_name, p_service_price, p_duration_minutes,
    p_booking_date, p_start_time, nullif(trim(p_notes), ''), 'completed', p_payment_method, 'balcao',
    coalesce(p_selected_products,'[]'::jsonb), v_products_price,
    case when p_payment_method = 'fidelidade' then coalesce(p_service_price, 0) else 0 end,
    case when p_payment_method = 'fidelidade' then p_service_name else null end,
    v_tip, p_professional_id
  ) returning id into v_id;

  return query select v_id, v_is_new;
end;
$function$;
revoke all on function public.admin_register_walkin_visit(text,text,text,numeric,integer,date,time without time zone,text,text,jsonb,numeric,uuid) from public, anon;
grant execute on function public.admin_register_walkin_visit(text,text,text,numeric,integer,date,time without time zone,text,text,jsonb,numeric,uuid) to authenticated, service_role;
