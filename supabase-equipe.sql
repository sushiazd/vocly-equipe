-- =====================================================================
-- Équipe TikTok Vocly : carrousels à poster + stats, pour les comptes tenus par les potes.
-- Tourne dans la même base Supabase que Prepa01 (mêmes comptes utilisateurs), avec ses propres
-- tables tk_* et son bucket privé tk-carrousels. Relançable sans risque.
--
-- Qui voit quoi :
--   - l'administrateur de Prepa01 (public.admins, fonction is_admin) voit tous les comptes TikTok ;
--   - un membre (tk_membres) voit les comptes TikTok de sa ligne, après avoir entré un code d'équipe ;
--   - tout membre voit les stats d'ensemble (ligne tk_stats « global ») ;
--   - personne n'écrit directement : le PC du propriétaire envoie tout avec la clé secrète
--     (equipe_site.py), les membres passent par les fonctions tk_rejoindre / tk_marquer / tk_telecharge.
-- =====================================================================

create table if not exists public.tk_comptes (
  id     text primary key,                 -- fr, en, es, it, de
  nom    text not null,                    -- « @vocly.es3 »
  court  text not null,                    -- « ES »
  qui    text,                             -- qui poste sur ce compte
  ordre  int  not null default 0,
  maj    timestamptz not null default now()
);

create table if not exists public.tk_membres (
  user_id uuid primary key references auth.users(id) on delete cascade,
  comptes text[] not null default '{}',
  cree    timestamptz not null default now()
);

create table if not exists public.tk_codes (
  code        text primary key,
  comptes     text[] not null,
  note        text,
  utilise_par uuid[] not null default '{}',
  actif       boolean not null default true,
  cree        timestamptz not null default now()
);

create table if not exists public.tk_carrousels (
  cle          text primary key,                       -- « es/carrousel-16 »
  compte       text not null references public.tk_comptes(id) on delete cascade,
  num          int  not null,
  nom          text not null,                          -- « ES 16 »
  titre        text,                                   -- titre TikTok (90 caractères max)
  legende      text,                                   -- description à coller
  slides       jsonb not null default '[]',            -- [{f: "…-01-couverture.png", a: "apercu/…jpg", o: octets}]
  date_prevue  date,
  heure_prevue text,
  etat         text not null default 'pret',           -- pret | poste
  rate         text,                                   -- créneau passé sans post : « 2026-12-03 21:00 »
  poste        jsonb,                                  -- relevé TikTok : {poste_le, vues, completion, nom}
  marque_poste timestamptz,                            -- « C'est posté » cliqué sur le site
  marque_par   uuid references auth.users(id) on delete set null,
  telecharge   timestamptz,                            -- dernier « Enregistrer les images » depuis le site
  cree         timestamptz,                            -- fabriqué le
  maj          timestamptz not null default now()
);
create index if not exists tk_carrousels_compte on public.tk_carrousels (compte, date_prevue);

create table if not exists public.tk_stats (
  id   text primary key,                               -- « global » ou « compte:es »
  data jsonb not null,
  maj  timestamptz not null default now()
);

-- ---------- Droits ----------
create or replace function public.tk_mes_comptes() returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when public.is_admin() then coalesce((select array_agg(id order by ordre) from public.tk_comptes), '{}')
    else coalesce((select comptes from public.tk_membres where user_id = auth.uid()), '{}')
  end
$$;

create or replace function public.tk_voit(c text) returns boolean
language sql stable security definer set search_path = public as $$
  select c = any(public.tk_mes_comptes())
$$;

create or replace function public.tk_membre() returns boolean
language sql stable security definer set search_path = public as $$
  select cardinality(public.tk_mes_comptes()) > 0
$$;

-- Ce que la page a besoin de savoir sur moi : mes comptes TikTok, admin ou pas, mon pseudo Prepa01
create or replace function public.tk_moi() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'comptes', to_jsonb(public.tk_mes_comptes()),
    'admin', public.is_admin(),
    'pseudo', (select pseudo from public.profiles where id = auth.uid()))
$$;

-- Entrer un code d'équipe : ajoute ses comptes TikTok à ma ligne (un code sert à plusieurs appareils)
create or replace function public.tk_rejoindre(p_code text) returns text[]
language plpgsql security definer set search_path = public as $$
declare c public.tk_codes;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select * into c from public.tk_codes where upper(code) = upper(trim(p_code)) and actif;
  if not found then raise exception 'Code inconnu ou désactivé'; end if;
  insert into public.tk_membres (user_id, comptes) values (auth.uid(), c.comptes)
  on conflict (user_id) do update
    set comptes = (select array_agg(distinct x) from unnest(public.tk_membres.comptes || excluded.comptes) x);
  update public.tk_codes set utilise_par = (select array_agg(distinct u) from unnest(utilise_par || auth.uid()) u)
   where code = c.code;
  return public.tk_mes_comptes();
end $$;

-- « C'est posté » / « Pas encore » sur un carrousel d'un de mes comptes
create or replace function public.tk_marquer(p_cle text, p_poste boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.tk_carrousels
     set marque_poste = case when p_poste then now() end,
         marque_par   = case when p_poste then auth.uid() end
   where cle = p_cle and public.tk_voit(compte);
end $$;

create or replace function public.tk_telecharge(p_cle text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.tk_carrousels set telecharge = now() where cle = p_cle and public.tk_voit(compte);
end $$;

-- Quitter l'équipe (mon compte Prepa01 reste)
create or replace function public.tk_quitter() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.tk_membres where user_id = auth.uid();
end $$;

-- Pour l'administrateur : qui a rejoint, avec quels comptes
create or replace function public.tk_equipe() returns table (pseudo text, comptes text[], cree timestamptz)
language sql stable security definer set search_path = public as $$
  select p.pseudo, m.comptes, m.cree
    from public.tk_membres m left join public.profiles p on p.id = m.user_id
   where public.is_admin()
   order by m.cree
$$;

revoke all on function public.tk_mes_comptes(), public.tk_voit(text), public.tk_membre(), public.tk_moi(),
  public.tk_rejoindre(text), public.tk_marquer(text, boolean), public.tk_telecharge(text), public.tk_quitter(),
  public.tk_equipe() from public, anon;
grant execute on function public.tk_mes_comptes(), public.tk_voit(text), public.tk_membre(), public.tk_moi(),
  public.tk_rejoindre(text), public.tk_marquer(text, boolean), public.tk_telecharge(text), public.tk_quitter(),
  public.tk_equipe() to authenticated;

-- ---------- Règles d'accès (lecture seule pour les membres) ----------
alter table public.tk_comptes    enable row level security;
alter table public.tk_membres    enable row level security;
alter table public.tk_codes      enable row level security;
alter table public.tk_carrousels enable row level security;
alter table public.tk_stats      enable row level security;

drop policy if exists tk_comptes_lire on public.tk_comptes;
create policy tk_comptes_lire on public.tk_comptes for select to authenticated using (public.tk_membre());

drop policy if exists tk_membres_lire on public.tk_membres;
create policy tk_membres_lire on public.tk_membres for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists tk_carrousels_lire on public.tk_carrousels;
create policy tk_carrousels_lire on public.tk_carrousels for select to authenticated using (public.tk_voit(compte));

drop policy if exists tk_stats_lire on public.tk_stats;
create policy tk_stats_lire on public.tk_stats for select to authenticated
  using ((id in ('global', 'direct') and public.tk_membre())
      or (id like 'compte:%' and public.tk_voit(substr(id, 8)))
      or (id like 'direct:%' and public.tk_voit(substr(id, 8))));
-- « direct » / « direct:<compte> » : écrites par la fonction tk-actualiser (relevé public sans le PC) ;
-- « etat:direct » (sa mémoire interne) ne correspond à aucune règle : illisible depuis le site.

-- tk_codes : aucune règle, donc illisible depuis le site (seule la clé secrète du PC y touche)
revoke all on public.tk_comptes, public.tk_membres, public.tk_codes, public.tk_carrousels, public.tk_stats from anon;
revoke insert, update, delete on public.tk_comptes, public.tk_membres, public.tk_codes, public.tk_carrousels, public.tk_stats from authenticated;
revoke all on public.tk_codes from authenticated;
grant select on public.tk_comptes, public.tk_membres, public.tk_carrousels, public.tk_stats to authenticated;
grant all on public.tk_comptes, public.tk_membres, public.tk_codes, public.tk_carrousels, public.tk_stats to service_role;

-- ---------- Slides : bucket privé, chemin <compte>/<carrousel-NN>/<fichier> ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tk-carrousels', 'tk-carrousels', false, 15728640, array['image/png', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists tk_carrousels_obj_lire on storage.objects;
create policy tk_carrousels_obj_lire on storage.objects for select to authenticated
  using (bucket_id = 'tk-carrousels' and public.tk_voit((storage.foldername(name))[1]));
