#!/bin/sh
# Kullanım: scripts/neon.sh <task-klasörü>   (örn. .agents/tasks/001-veri-toplayici)
T="$1"; MODEL="${MODEL:-gemini-4-neon-medium}"
ALLOW='{"permissions":{"allow":["command(git diff)","command(git status)","command(git log)","command(git show)","command(ls)","command(cat)","command(rg)","command(grep)","command(find)","command(head)","command(tail)","command(wc)","command(sort)","command(diff)","command(pwd)","command(cd)","command(echo)","command(tree)","command(jq)","command(basename)","command(dirname)","command(which)","command(date)","command(tr)","command(cut)","command(uniq)","command(stat)","command(du)","command(true)","command(npm)","command(npx)","command(node)","command(tsx)","command(cp)","command(mv)","command(mkdir)","command(touch)","command(sed)","command(awk)","command(file)"]}}'
agy -p "Read $T/BRIEF.md and docs/DESIGN.md, then carry out the brief exactly. Run plain commands, one per call (you are already in the project root: no cd, no && chains). Finish by writing $T/REPORT.md." \
  --model "$MODEL" --mode accept-edits --settings "$ALLOW" --print-timeout 3000s > "$T/run.log" 2>&1 || true
git status --short | tail -20
echo "report: $([ -f "$T/REPORT.md" ] && echo yes || echo MISSING)"
