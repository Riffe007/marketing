-- X joins the platforms the hub posts to directly.
alter table public.social_posts drop constraint social_posts_platform_check;
alter table public.social_posts add constraint social_posts_platform_check
  check (platform in ('facebook', 'instagram', 'linkedin', 'x'));
