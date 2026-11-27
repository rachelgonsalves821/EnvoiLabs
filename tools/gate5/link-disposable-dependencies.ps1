param(
  [Parameter(Mandatory)][string]$DisposableRoot
)

$ErrorActionPreference = 'Stop'
$installedRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$parent = (Resolve-Path -LiteralPath (Join-Path $installedRoot '..')).Path
$targetRoot = (Resolve-Path -LiteralPath $DisposableRoot).Path
if (-not $targetRoot.StartsWith($parent + [IO.Path]::DirectorySeparatorChar) -or
    $targetRoot -eq $installedRoot -or
    -not (Test-Path -LiteralPath (Join-Path $targetRoot '.git')) -or
    (git -C $targetRoot status --porcelain) -or
    (git -C $targetRoot symbolic-ref -q HEAD 2>$null)) {
  throw 'Expected a clean, detached sibling checkout inside the Labs workspace'
}

function Mirror-Links([string]$source, [string]$destination) {
  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  foreach ($entry in Get-ChildItem -LiteralPath $source -Force) {
    $path = Join-Path $destination $entry.Name
    if ($entry.Name -eq '.vite') { continue }
    if ($entry.LinkType) {
      $linkTarget = [string]@($entry.Target)[0]
      if ($linkTarget.StartsWith($installedRoot + [IO.Path]::DirectorySeparatorChar) -and
          -not $linkTarget.StartsWith((Join-Path $installedRoot 'node_modules') +
            [IO.Path]::DirectorySeparatorChar)) {
        $linkTarget = $targetRoot + $linkTarget.Substring($installedRoot.Length)
      }
      New-Item -ItemType Junction -Path $path -Target $linkTarget | Out-Null
    } elseif ($entry.PSIsContainer) {
      if ($entry.Name -eq '.bin') {
        New-Item -ItemType Junction -Path $path -Target $entry.FullName | Out-Null
      } else {
        Mirror-Links $entry.FullName $path
      }
    }
  }
}

$rootModules = [IO.Path]::GetFullPath((Join-Path $targetRoot 'node_modules'))
if (-not $rootModules.StartsWith($targetRoot + [IO.Path]::DirectorySeparatorChar) -or
    (Split-Path $rootModules -Leaf) -ne 'node_modules') {
  throw 'Unsafe disposable dependency path'
}
if (Test-Path -LiteralPath $rootModules) {
  $existing = Get-Item -LiteralPath $rootModules -Force
  if ($existing.LinkType) { throw 'Refusing to replace an existing dependency link' }
  $unexpected = @(Get-ChildItem -LiteralPath $rootModules -Force |
    Where-Object Name -NotIn @('.pnpm', '.modules.yaml'))
  if ($unexpected.Count) {
    throw 'Refusing to replace populated disposable dependencies'
  }
  Remove-Item -LiteralPath $rootModules -Recurse -Force
}
New-Item -ItemType Junction -Path $rootModules `
  -Target (Join-Path $installedRoot 'node_modules') | Out-Null

$workspaces = @('apps\web', 'packages\ai', 'packages\contracts',
    'packages\core', 'packages\integrations', 'packages\services',
    'packages\testing', 'packages\ui')
foreach ($relative in $workspaces) {
  $source = Join-Path $installedRoot (Join-Path $relative 'node_modules')
  if (-not (Test-Path -LiteralPath $source)) { continue }
  $destination = Join-Path $targetRoot (Join-Path $relative 'node_modules')
  if (Test-Path -LiteralPath $destination) {
    throw "Refusing existing workspace dependency path: $relative"
  }
  Mirror-Links $source $destination
}

# The installed checkout can predate an added workspace dependency. Complete
# only those links from the detached source's own package manifests.
$workspacePaths = @{}
foreach ($relative in $workspaces) {
  $manifest = Get-Content -LiteralPath (Join-Path $targetRoot `
    (Join-Path $relative 'package.json')) -Raw | ConvertFrom-Json
  $workspacePaths[$manifest.name] = Join-Path $targetRoot $relative
}
foreach ($relative in $workspaces) {
  $manifest = Get-Content -LiteralPath (Join-Path $targetRoot `
    (Join-Path $relative 'package.json')) -Raw | ConvertFrom-Json
  foreach ($group in @($manifest.dependencies, $manifest.devDependencies)) {
    if (-not $group) { continue }
    foreach ($dependency in $group.PSObject.Properties) {
      if ($dependency.Value -notlike 'workspace:*') { continue }
      if (-not $workspacePaths.ContainsKey($dependency.Name)) {
        throw "Unknown workspace dependency: $($dependency.Name)"
      }
      $scope = Join-Path (Join-Path $targetRoot `
        (Join-Path $relative 'node_modules')) '@envoi-labs'
      New-Item -ItemType Directory -Path $scope -Force | Out-Null
      $link = Join-Path $scope ($dependency.Name -replace '^@envoi-labs/', '')
      if (-not (Test-Path -LiteralPath $link)) {
        New-Item -ItemType Junction -Path $link `
          -Target $workspacePaths[$dependency.Name] | Out-Null
      }
    }
  }
}
Write-Output "Linked installed dependencies into detached $(git -C $targetRoot rev-parse --short HEAD)"
