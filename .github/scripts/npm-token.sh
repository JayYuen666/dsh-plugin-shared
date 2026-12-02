#!/usr/bin/env bash
# publish.yml 里静态 token 的唯一真源：清洗规则（剔 CR/LF 与空白）与形态判定原来散在三个步骤里
# 各写一份，改一处漏一处就会出现「预检通过、publish 401」这类只在发版时才暴露的偏差。
#
# 本仓把 NPM_TOKEN 当 OIDC trusted publishing 的后备：形态不合格（贴进了引号/说明文字、误贴
# GitHub token）不是工作流该红的理由，而是「这一枚不能用」——调用方据此告警并走 OIDC，真正的
# 判据留给 publish 步的认证结果。
#
# 用法（凭据只从环境读，不写进任何跨步骤介质）：
#   TOKEN="<secret>" bash .github/scripts/npm-token.sh normalize   # 清洗后的 token，空串表示没配
#   TOKEN="<secret>" bash .github/scripts/npm-token.sh verdict     # none|ok|odd|foreign|junk
set -euo pipefail

normalize() {
  printf '%s' "${TOKEN:-}" | tr -d '\r\n[:space:]'
}

# verdict 的取值语义：
#   none    没有配置 secret，正常走 OIDC
#   ok      npm_ 开头且不含非法字符，可以交给 whoami 验证
#   odd     前缀不是 npm_，仍交给 whoami 由 registry 定论
#   foreign ghp_/github_pat_ 形态，对 npmjs 必然无效，直接弃用
#   junk    混入了引号、说明文字之类，直接弃用
verdict() {
  local tidy
  tidy="$(normalize)"
  if [ -z "$tidy" ]; then
    printf 'none'
    return 0
  fi
  case "$tidy" in
  npm_*) ;;
  ghp_* | github_pat_*)
    printf 'foreign'
    return 0
    ;;
  *)
    printf 'odd'
    return 0
    ;;
  esac
  # 只判「有没有杂质」，不报长度：字符数是关于凭据本身的信息，CI 日志会长期留存。
  if [ "$(printf %s "$tidy" | tr -d "A-Za-z0-9_-" | wc -c | tr -d " ")" != "0" ]; then
    printf 'junk'
    return 0
  fi
  printf 'ok'
}

case "${1:-}" in
normalize)
  normalize
  printf '\n'
  ;;
verdict)
  verdict
  printf '\n'
  ;;
*)
  echo "用法: $0 normalize|verdict" >&2
  exit 2
  ;;
esac
