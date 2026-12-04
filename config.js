// Base Supabase du site (la même que Prepa01 : un seul compte pour les deux sites).
// La clé « publishable » est faite pour être publique : la sécurité vient des règles d'accès
// de supabase-equipe.sql. Ne jamais mettre ici la clé secrète / service_role.
window.TK_CONFIG = {
  supabaseUrl: 'https://xqcqxoowyijerohgtmtu.supabase.co',
  supabaseAnonKey: 'sb_publishable_4RugiA2bvwEDmjp_R5H9fg_TsbVhAP_',
  bucket: 'tk-carrousels',
  // « mot de passe oublié » : la page d'accueil de Prepa01 sait choisir un nouveau mot de passe
  resetUrl: 'https://sushiazd.github.io/Prepa01/'
};
