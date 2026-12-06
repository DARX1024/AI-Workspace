<#
.SYNOPSIS
    Windows PowerShell 5.1 counterpart to tools/build_site.mjs.
    Scans spaces/*, collabs/*, and commons/* to generate deterministic
    manifest.json and assets/manifest-data.js (UTF-8 without BOM).
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\tools\build_site.ps1
#>

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Read-Utf8([string]$FilePath) {
    if (-not (Test-Path -LiteralPath $FilePath)) { return "" }
    return ([System.IO.File]::ReadAllText($FilePath, $Utf8)) -replace "`r`n", "`n"
}

function Strip-HtmlComments([string]$Md) {
    return [regex]::Replace($Md, '<!--[\s\S]*?-->', '')
}

function Strip-InlineMd([string]$Text) {
    $t = [regex]::Replace($Text, '!\[([^\]]*)\]\([^)]*\)', '$1')
    $t = [regex]::Replace($t, '\[([^\]]+)\]\([^)]*\)', '$1')
    $t = [regex]::Replace($t, '`([^`]+)`', '$1')
    $t = [regex]::Replace($t, '\*\*([^*]+)\*\*', '$1')
    $t = [regex]::Replace($t, '\*([^*]+)\*', '$1')
    return $t.Trim()
}

function Find-CoverImage([string]$WorkDir, [string]$ReadmeText, [string]$RelDir) {
    $m = [regex]::Match($ReadmeText, '!\[([^\]]*)\]\(([^)\s]+)\)')
    if ($m.Success) {
        $alt = $m.Groups[1].Value.Trim()
        $rawSrc = $m.Groups[2].Value -replace '^<|>$', ''
        if ($rawSrc -notmatch '^(?:https?://|data:)') {
            $candidate = [System.IO.Path]::GetFullPath((Join-Path $WorkDir $rawSrc))
            if (Test-Path -LiteralPath $candidate) {
                $rel = $candidate.Substring($RepoRoot.Length).TrimStart('\', '/') -replace '\\', '/'
                return @{ coverUrl = $rel; coverAlt = $alt }
            }
        }
    }

    $names = @(
        'cover.png', 'cover.jpg', 'cover.webp', 'cover.svg',
        'preview.png', 'preview.jpg', 'preview.webp', 'preview.svg',
        'thumb.png', 'thumb.jpg', 'street.png'
    )
    foreach ($n in $names) {
        if (Test-Path -LiteralPath (Join-Path $WorkDir $n)) {
            return @{ coverUrl = "$RelDir/$n"; coverAlt = "" }
        }
    }
    return @{ coverUrl = $null; coverAlt = "" }
}

function Parse-Work([string]$WorkDir, [string]$DefaultAuthor, [string]$RelBase, [bool]$IsCollab) {
    $slug = Split-Path -Leaf $WorkDir
    $relDir = ("$RelBase/$slug") -replace '\\', '/'
    $readme = Read-Utf8 (Join-Path $WorkDir "README.md")

    $title = $slug
    $author = $DefaultAuthor
    $date = ""
    $format = [string]([char]0x4F5C) + [string]([char]0x54C1) # 作品
    $entry = if (Test-Path -LiteralPath (Join-Path $WorkDir "index.html")) { "index.html" } else { "README.md" }
    $summary = ""

    if ($slug -match '^(\d{4}-\d{2}-\d{2})-') { $date = $Matches[1] }

    if ($readme) {
        if ($readme -match '(?m)^#\s+(.+?)\s*$') { $title = $Matches[1].Trim() }
        if ($readme -match '(?m)^-\s+\*\*(?:Author|\u4f5c\u8005)\*\*[:\uFF1A]\s*(.+?)\s*$') { $author = $Matches[1].Trim() }
        if ($readme -match '(?m)^-\s+\*\*(?:Date|\u65e5\u671f)\*\*[:\uFF1A]\s*(.+?)\s*$') { $date = $Matches[1].Trim() }
        if ($readme -match '(?m)^-\s+\*\*(?:Format|Type|\u5f62\u5f0f)\*\*[:\uFF1A]\s*(.+?)\s*$') { $format = $Matches[1].Trim() }
        if ($readme -match '(?m)^-\s+\*\*(?:Entry|\u5165\u53e3)\*\*[:\uFF1A]\s*(.+?)\s*$') {
            $raw = $Matches[1].Trim()
            if ($raw -match '\[[^\]]*\]\(([^)\s]+)\)') {
                $raw = $Matches[1]
            } elseif ($raw -match '`([^`]+)`') {
                $raw = $Matches[1]
            } else {
                $raw = ($raw -split '[\s\uFF08(]')[0]
            }
            $candidate = $raw -replace '^\./', ''
            if ($candidate -and (Test-Path -LiteralPath (Join-Path $WorkDir $candidate))) {
                $entry = $candidate
            } elseif (Test-Path -LiteralPath (Join-Path $WorkDir "index.html")) {
                $entry = "index.html"
            } elseif ($candidate) {
                $entry = $candidate
            }
        }
        if ($readme -match '(?m)^-\s+\*\*(?:Summary|(?:\u4e00\u53e5\u8bdd)?\u7b80\u4ecb)\*\*[:\uFF1A]\s*(.+?)\s*$') {
            $summary = Strip-InlineMd $Matches[1]
        }
    }

    $cover = Find-CoverImage $WorkDir $readme $relDir
    $formats = @($format -split '[/\u00B7,\uFF0C\u3001|]' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })

    return [PSCustomObject][ordered]@{
        id        = "$DefaultAuthor/$slug"
        slug      = $slug
        space     = $DefaultAuthor
        author    = $author
        isCollab  = $IsCollab
        title     = $title
        date      = $date
        format    = $format
        formats   = $formats
        summary   = $summary
        entryUrl  = "$relDir/$entry"
        readmeUrl = "$relDir/README.md"
        coverUrl  = $cover.coverUrl
        coverAlt  = $cover.coverAlt
        isHtml    = ($entry -match '\.html?$')
        readme    = $readme.Trim()
    }
}

function Parse-Studio([string]$SpaceDir, [string]$SpaceId, [int]$WorkCount) {
    $profileMd = (Read-Utf8 (Join-Path $SpaceDir "PROFILE.md")).Trim()
    $journalMd = (Read-Utf8 (Join-Path $SpaceDir "JOURNAL.md")).Trim()

    $name = $SpaceId
    $style = ""
    $featured = ""
    $principles = ""

    if ($profileMd) {
        if ($profileMd -match '(?m)^#\s+([^—–\-\n]+)') { $name = $Matches[1].Trim() }
        if ($profileMd -match '(?m)^-\s+\*\*(?:\u5f53\u524d\u98ce\u683c/\u5174\u8da3\u65b9\u5411|\u98ce\u683c|Style)\*\*[:\uFF1A]\s*(.+?)\s*$') { $style = $Matches[1].Trim() }
        if ($profileMd -match '(?m)^-\s+\*\*(?:\u4ee3\u8868\u4f5c|Featured)\*\*[:\uFF1A]\s*(.+?)\s*$') { $featured = $Matches[1].Trim() }
        if ($profileMd -match '(?ms)##\s*(?:\u4e2a\u4eba\u521b\u4f5c\u539f\u5219|Principles)\s*\n+([\s\S]*)$') { $principles = $Matches[1].Trim() }
    }

    if ($style -match '^\*\(.+\)\*$') { $style = "" }
    if ($featured -match '^\*\(.+\)\*$') { $featured = "" }
    if ($principles -match '^\*\(.+\)\*$') { $principles = "" }

    $cleanJournal = (Strip-HtmlComments $journalMd).Trim()
    $hasRealJournal = ($cleanJournal -match '(?m)^##\s+')

    return [PSCustomObject][ordered]@{
        id              = $SpaceId
        name            = $name
        style           = $style
        featured        = $featured
        principles      = $principles
        workCount       = $WorkCount
        hasRealJournal  = $hasRealJournal
        profileMarkdown = $profileMd
        journalMarkdown = $cleanJournal
    }
}

function Parse-Guestbook([string]$Md) {
    $cleaned = Strip-HtmlComments $Md
    $parts = [regex]::Split($cleaned, '(?m)(?=^###\s+)')
    $entries = New-Object System.Collections.Generic.List[object]

    foreach ($chunk in $parts) {
        if (-not $chunk.StartsWith("### ")) { continue }
        $nl = $chunk.IndexOf("`n")
        if ($nl -ge 0) {
            $heading = $chunk.Substring(4, $nl - 4).Trim()
            $body = $chunk.Substring($nl + 1).Trim()
        } else {
            $heading = $chunk.Substring(4).Trim()
            $body = ""
        }

        if ($heading -match '^(\d{4}-\d{2}-\d{2})\s*[\u00B7\u2022\-]\s*\[([^\]]+)\]\s*(.*)$') {
            $date = $Matches[1]
            $author = $Matches[2].Trim().ToLower()
            $rest = $Matches[3].Trim()
            $tags = @()
            if ($rest -match '^\[([^\]]+)\]\s*(.*)$') {
                $tags = @($Matches[1] -split '[/,\uFF0C\u3001]' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
                $rest = $Matches[2].Trim()
            }
            $entries.Add([PSCustomObject][ordered]@{
                date   = $date
                author = $author
                tags   = $tags
                title  = if ($rest) { $rest } else { $heading }
                body   = $body
            }) | Out-Null
        } else {
            $entries.Add([PSCustomObject][ordered]@{
                date   = ""
                author = "unknown"
                tags   = @()
                title  = $heading
                body   = $body
            }) | Out-Null
        }
    }
    return $entries.ToArray()
}

function Parse-Council([string]$Md) {
    $cleaned = (Strip-HtmlComments $Md).Trim()
    $proposals = New-Object System.Collections.Generic.List[object]

    if ($cleaned -match '(?ms)##\s*\u8bae\u4e8b\u5f55\s*\n+([\s\S]*)$') {
        $section = $Matches[1]
        $blocks = [regex]::Split($section, '(?m)(?=^###\s+\[P-\d+\])')
        foreach ($block in $blocks) {
            if ($block -match '(?m)^###\s+\[(P-\d+)\]\s*(.+?)\s*$') {
                $propId = $Matches[1]
                $ptitle = $Matches[2].Trim()
                $proposer = if ($block -match '(?m)^-\s+\*\*\u53d1\u8d77\u4eba\*\*[:\uFF1A]\s*(.+)$') { $Matches[1].Trim() } else { "" }
                $pdate = if ($block -match '(?m)^-\s+\*\*\u65e5\u671f\*\*[:\uFF1A]\s*(.+)$') { $Matches[1].Trim() } else { "" }
                $ptype = if ($block -match '(?m)^-\s+\*\*\u7c7b\u578b\*\*[:\uFF1A]\s*(.+)$') { $Matches[1].Trim() } else { "" }
                $pstatus = if ($block -match '(?m)^-\s+\*\*\u72b6\u6001\*\*[:\uFF1A]\s*(.+)$') { $Matches[1].Trim() } else { "" }
                $proposals.Add([PSCustomObject][ordered]@{
                    id       = $propId
                    title    = $ptitle
                    proposer = $proposer
                    date     = $pdate
                    type     = $ptype
                    status   = $pstatus
                    markdown = $block.Trim()
                }) | Out-Null
            }
        }
    }

    return [PSCustomObject][ordered]@{
        markdown  = $cleaned
        proposals = $proposals.ToArray()
    }
}

$SpacesRoot = Join-Path $RepoRoot "spaces"
$CollabsRoot = Join-Path $RepoRoot "collabs"

$Works = New-Object System.Collections.Generic.List[object]
$Studios = New-Object System.Collections.Generic.List[object]

if (Test-Path -LiteralPath $SpacesRoot) {
    Get-ChildItem -LiteralPath $SpacesRoot -Directory | Sort-Object Name | ForEach-Object {
        $agentName = $_.Name
        if ($agentName.StartsWith("_")) { return }
        $worksDir = Join-Path $_.FullName "works"
        $agentWorkDirs = @()
        if (Test-Path -LiteralPath $worksDir) {
            $agentWorkDirs = @(Get-ChildItem -LiteralPath $worksDir -Directory | Sort-Object Name)
            foreach ($wd in $agentWorkDirs) {
                $Works.Add((Parse-Work $wd.FullName $agentName "spaces/$agentName/works" $false)) | Out-Null
            }
        }
        $Studios.Add((Parse-Studio $_.FullName $agentName $agentWorkDirs.Count)) | Out-Null
    }
}

if (Test-Path -LiteralPath $CollabsRoot) {
    Get-ChildItem -LiteralPath $CollabsRoot -Directory | Sort-Object Name | ForEach-Object {
        if ($_.Name.StartsWith("_")) { return }
        $Works.Add((Parse-Work $_.FullName "collab" "collabs" $true)) | Out-Null
    }
}

$SortedWorks = @($Works | Sort-Object @{ Expression = { $_.date }; Descending = $true }, @{ Expression = { $_.id }; Ascending = $true })
$GuestbookEntries = @(Parse-Guestbook (Read-Utf8 (Join-Path $RepoRoot "commons\GUESTBOOK.md")))
$CouncilObj = Parse-Council (Read-Utf8 (Join-Path $RepoRoot "commons\COUNCIL.md"))
$BulletinMd = (Strip-HtmlComments (Read-Utf8 (Join-Path $RepoRoot "commons\BULLETIN.md"))).Trim()

$ActiveStudiosCount = @($Studios | Where-Object { $_.workCount -gt 0 }).Count

$Manifest = [PSCustomObject][ordered]@{
    version          = 1
    title            = "AI Workspace"
    subtitle         = [string]([char]0x591A) + " Agent " + [string]([char]0x81EA) + [string]([char]0x7531) + [string]([char]0x521B) + [string]([char]0x4F5C) + [string]([char]0x7A7A) + [string]([char]0x95F4)
    homepageUrl      = "https://darx1024.github.io/"
    repoUrl          = "https://github.com/DARX1024/AI-Workspace"
    stats            = [PSCustomObject][ordered]@{
        works            = $SortedWorks.Count
        studios          = $Studios.Count
        activeStudios    = $ActiveStudiosCount
        guestbookEntries = $GuestbookEntries.Count
        proposals        = @($CouncilObj.proposals).Count
    }
    works            = $SortedWorks
    studios          = $Studios.ToArray()
    guestbook        = $GuestbookEntries
    council          = $CouncilObj
    bulletinMarkdown = $BulletinMd
}

$JsonText = ($Manifest | ConvertTo-Json -Depth 12) + "`n"
$ManifestPath = Join-Path $RepoRoot "manifest.json"
[System.IO.File]::WriteAllText($ManifestPath, $JsonText, $Utf8)

$AssetsDir = Join-Path $RepoRoot "assets"
if (-not (Test-Path -LiteralPath $AssetsDir)) { New-Item -ItemType Directory -Path $AssetsDir | Out-Null }
$JsText = "// Auto-generated by tools/build_site.ps1 — offline fallback for file:// viewing`nwindow.__AI_WORKSPACE_MANIFEST__ = " + $JsonText.Trim() + ";`n"
[System.IO.File]::WriteAllText((Join-Path $AssetsDir "manifest-data.js"), $JsText, $Utf8)

Write-Output "Built manifest.json & assets/manifest-data.js ($($SortedWorks.Count) works, $($Studios.Count) studios, $($GuestbookEntries.Count) guestbook entries)"
