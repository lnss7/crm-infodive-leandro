-- Story 11.1: a função de gatilho de 0043 ficou com o EXECUTE padrão de PUBLIC (e, por ele, crm_public).
-- O privilégio só é checado no CREATE TRIGGER, então o gatilho continua disparando.
REVOKE ALL ON FUNCTION public.crm_profiles_guard_self_update() FROM PUBLIC;
