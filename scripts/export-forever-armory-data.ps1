param([Parameter(Mandatory)][string]$Tables)

$ErrorActionPreference = 'Stop'
$dataDirectory = Join-Path $PSScriptRoot '../src/data'
$build = '1.60.1.71139'
$hotfixSource = 'https://raw.githubusercontent.com/wowsims/gamedata/462b08c87ac5b4cf0012041b866d600cc012dd51/items/items.txt'

function Read-GameTable([string]$Name) {
    Import-Csv -LiteralPath (Join-Path $Tables "$Name.csv")
}

function Save-Data([string]$Name, $Value) {
    $json = $Value | ConvertTo-Json -Depth 8 -Compress
    Set-Content -LiteralPath (Join-Path $dataDirectory $Name) -Value $json -Encoding utf8
}

# DB2 CSVs come from https://wago.tools/db2/<table>/csv?build=1.60.1.71139.
# Items omitted from the Forever client get the documented Classic estimates from the KB export.
$levels = [ordered]@{}
$twoHand = [System.Collections.Generic.HashSet[int]]::new()
foreach ($row in (Read-GameTable 'ItemSparse')) {
    if ([int]$row.InventoryType -gt 0 -and [int]$row.ItemLevel -gt 0) {
        $levels[[string]$row.ID] = [int]$row.ItemLevel
        if ([int]$row.InventoryType -eq 17) { [void]$twoHand.Add([int]$row.ID) }
    }
}
# The live hotfix export includes observed gear omitted from the base ItemSparse table.
$hotfixItems = Get-Content -LiteralPath (Join-Path $Tables 'wowsims-items.txt') -Raw
foreach ($item in [regex]::Matches($hotfixItems, '(?m)^(\d+) [^\r\n]+\r?\nitem +([^\r\n]+)\r?\nlevel +ilvl (\d+)\b')) {
    $id = $item.Groups[1].Value
    $level = [int]$item.Groups[3].Value
    if ($level -gt 0) {
        $levels[$id] = $level
        if ($item.Groups[2].Value -match ', two-hand$') { [void]$twoHand.Add([int]$id) }
    }
}
$fallback = [ordered]@{}
$kb = Get-Content -LiteralPath (Join-Path $Tables 'kb-items.json') -Raw | ConvertFrom-Json
foreach ($row in $kb) {
    $id = [string]$row.id
    if (!$levels.Contains($id) -and $row.estimated -eq 1 -and $row.item_level -gt 0 -and $row.item_class -in @('Armor', 'Weapon')) {
        $fallback[$id] = [int]$row.item_level
        if ($row.slot -eq 'Two-Hand') { [void]$twoHand.Add([int]$id) }
    }
}
Save-Data 'foreverItemLevels.json' ([ordered]@{
    build = $build
    sources = @("https://wago.tools/db2/ItemSparse/csv?build=$build", $hotfixSource, 'https://gblaku.github.io/wow-forever-kb/api/items.json')
    levels = $levels
    classicEstimates = $fallback
    twoHand = @($twoHand | Sort-Object)
})

$classTrees = [ordered]@{ Warrior = '1117'; Paladin = '1100'; Hunter = '1091'; Rogue = '1111'; Priest = '1114'; Shaman = '1082'; Mage = '1112'; Warlock = '1116'; Druid = '1089' }
$nodes = Read-GameTable 'TraitNode' | Group-Object ID -AsHashTable -AsString
$entries = Read-GameTable 'TraitNodeEntry' | Group-Object ID -AsHashTable -AsString
$definitions = Read-GameTable 'TraitDefinition' | Group-Object ID -AsHashTable -AsString
$names = Read-GameTable 'SpellName' | Group-Object ID -AsHashTable -AsString
$spells = Read-GameTable 'SpellMisc' | Group-Object SpellID -AsHashTable -AsString
$icons = Read-GameTable 'ManifestInterfaceData' | Group-Object ID -AsHashTable -AsString
$links = Read-GameTable 'TraitNodeXTraitNodeEntry'
$classes = [ordered]@{}
foreach ($className in $classTrees.Keys) {
    $slots = @(@{}, @{}, @{})
    foreach ($link in $links) {
        $node = $nodes[$link.TraitNodeID] | Select-Object -First 1
        if (!$node -or $node.TraitTreeID -ne $classTrees[$className]) { continue }
        $x = [int]$node.PosX
        $tree = if ($x -ge 9000) { 2 } elseif ($x -ge 4900) { 1 } else { 0 }
        $col = [int][Math]::Round(($x - @(1020, 5020, 9080)[$tree]) / 600)
        $row = [int][Math]::Round(([int]$node.PosY - 2130) / 600)
        if ($col -lt 0 -or $col -gt 3 -or $row -lt 0 -or $row -gt 6) { continue }
        $entry = $entries[$link.TraitNodeEntryID] | Select-Object -First 1
        if (!$entry -or [int]$entry.MaxRanks -lt 1) { continue }
        $definition = $definitions[$entry.TraitDefinitionID] | Select-Object -First 1
        if (!$definition -or !$definition.SpellID) { continue }
        $spell = $spells[$definition.SpellID] | Where-Object { $_.DifficultyID -eq '0' } | Select-Object -First 1
        $iconId = if ([int]$definition.OverrideIcon -gt 0) { $definition.OverrideIcon } else { $spell.SpellIconFileDataID }
        $icon = if ($iconId) { ($icons[$iconId] | Select-Object -First 1).FileName } else { '' }
        $spellName = ($names[$definition.SpellID] | Select-Object -First 1).Name_lang
        $name = if ($definition.OverrideName_lang) { $definition.OverrideName_lang } else { $spellName }
        if (!$name) { continue }
        $key = "$row,$col"
        if (!$slots[$tree].ContainsKey($key)) { $slots[$tree][$key] = @() }
        $slots[$tree][$key] += [ordered]@{
            id = [int]$definition.ID; name = $name; spellId = [int]$definition.SpellID; maxRank = [int]$entry.MaxRanks
            row = $row + 1; column = $col + 1; icon = [System.IO.Path]::GetFileNameWithoutExtension([string]$icon).ToLowerInvariant()
        }
    }
    $classes[$className] = @($slots | ForEach-Object {
        ,@($_.Values | ForEach-Object { $_ } | Sort-Object { $_.row }, { $_.column }, { $_.id })
    })
}
Save-Data 'foreverTalentLayouts.json' ([ordered]@{ build = $build; source = 'https://wago.tools/db2/TraitNode?build=1.60.1.71139'; classes = $classes })
