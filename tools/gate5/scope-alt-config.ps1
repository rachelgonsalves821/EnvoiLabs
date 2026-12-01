function ConvertTo-Gate5AltConfig {
  param([Parameter(Mandatory)][string]$Source)
  $config = $Source
  $replacements = [ordered]@{
    'shadow_port = 54320' = 'shadow_port = 55725'
    'port = 54321' = 'port = 55721'
    'port = 54322' = 'port = 55722'
    'port = 54324' = 'port = 55724'
    'http://127.0.0.1:3100' = 'http://127.0.0.1:55700'
  }
  foreach ($original in $replacements.Keys) {
    $expected = if ($original -eq 'http://127.0.0.1:3100') { 3 } else { 1 }
    if ([regex]::Matches($config, [regex]::Escape($original)).Count -ne $expected) {
      throw 'Alternate Auth config source differs from the reviewed port map'
    }
    $config = $config.Replace($original, $replacements[$original])
  }
  $config += "`n[studio]`nport = 55723`n"
  if ($config -match '127\.0\.0\.1:3100|\b5432[0-9]\b') {
    throw 'Alternate Auth config still names a default fixture port'
  }
  return $config
}
