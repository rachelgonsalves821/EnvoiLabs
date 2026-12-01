-- The caller may add display-only keys to a quote. Opposing evidence sides
-- compare the authoritative versioned source span, not the whole JSON object.
create function internal.gate3_exact_quote_span(supplied_quote jsonb)
returns jsonb language plpgsql immutable security definer set search_path = '' as $$
begin
    if jsonb_typeof(supplied_quote) is distinct from 'object'
        or jsonb_typeof(supplied_quote -> 'studyId') is distinct from 'string'
        or jsonb_typeof(supplied_quote -> 'transcriptId') is distinct from 'string'
        or jsonb_typeof(supplied_quote -> 'sourceVersion') is distinct from 'string'
        or jsonb_typeof(supplied_quote -> 'startChar') is distinct from 'number'
        or jsonb_typeof(supplied_quote -> 'endChar') is distinct from 'number'
        or jsonb_typeof(supplied_quote -> 'exactText') is distinct from 'string'
    then return null; end if;
    return jsonb_build_array(supplied_quote -> 'studyId',
        supplied_quote -> 'transcriptId', supplied_quote -> 'sourceVersion',
        supplied_quote -> 'startChar', supplied_quote -> 'endChar',
        supplied_quote -> 'exactText');
end;
$$;
revoke all on function internal.gate3_exact_quote_span(jsonb)
    from public, anon, authenticated, service_role;

create or replace function internal.gate3_summary_evidence_sides_disjoint(
    supplied_summary jsonb
) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
    theme jsonb;
    quote jsonb;
    span jsonb;
begin
    if jsonb_typeof(supplied_summary -> 'themes') is distinct from 'array'
    then return false; end if;
    for theme in select value from jsonb_array_elements(
        supplied_summary -> 'themes')
    loop
        if jsonb_typeof(theme -> 'supportingQuotes') is distinct from 'array'
            or jsonb_typeof(theme -> 'contradictingQuotes') is distinct from 'array'
        then return false; end if;
        if exists (select 1 from jsonb_array_elements(
            (theme -> 'supportingQuotes') || (theme -> 'contradictingQuotes'))
            as candidate(value)
            where internal.gate3_exact_quote_span(candidate.value) is null)
        then return false; end if;
        for quote in select value from jsonb_array_elements(
            theme -> 'supportingQuotes')
        loop
            span := internal.gate3_exact_quote_span(quote);
            if exists (select 1 from jsonb_array_elements(
                theme -> 'contradictingQuotes') as opposing(value)
                where internal.gate3_exact_quote_span(opposing.value) = span)
            then return false; end if;
        end loop;
    end loop;
    return true;
end;
$$;
