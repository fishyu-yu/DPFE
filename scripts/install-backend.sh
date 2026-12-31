#!/bin/sh
set -eu

fail() {
    printf '安装失败：%s\n查看日志：docker compose logs --tail=100 dppffe\n' "$1" >&2
    exit 1
}

mode=backend
dry_run=0
port=${PORT:-8010}
origins=${WEB_ALLOWED_ORIGINS:-}
frontend_origin=${WEB_FRONTEND_ORIGIN:-}
while [ "$#" -gt 0 ]; do
    case $1 in
        --mode)
            [ "$#" -ge 2 ] || fail '--mode 缺少参数'
            case $2 in backend|integrated) mode=$2 ;; *) fail '--mode 只能是 backend 或 integrated' ;; esac
            shift ;;
        --dry-run) dry_run=1 ;;
        --port|--web-allowed-origins|--frontend-origin)
            [ "$#" -ge 2 ] || fail "$1 缺少参数"
            case $1 in
                --port) port=$2 ;;
                --web-allowed-origins) origins=$2 ;;
                --frontend-origin) origins=$2; frontend_origin=$2 ;;
            esac
            shift ;;
        -h|--help)
            echo 'sh scripts/install-backend.sh [--mode backend|integrated] [--dry-run] [--port 8010] [--web-allowed-origins https://exam.example.org] [--frontend-origin https://web.example.org]'
            exit 0 ;;
        *) fail '未知参数，请用 --help 查看用法' ;;
    esac
    shift
done

target=service
volume_name=dpfe-backend-study
if [ "$mode" = integrated ]; then
    target=full
    volume_name=dppffe-study
fi

CDPATH= cd "$(dirname "$0")/.." || fail '找不到安装目录'
[ -f compose.yaml ] || fail '请在源码或完整后端包中运行'
[ ! -L .env ] && { [ ! -e .env ] || [ -f .env ]; } || fail '.env 必须是普通文件'
unset PORT WEB_ALLOWED_ORIGINS WEB_FRONTEND_ORIGIN BUILD_TARGET ADMIN_USER ADMIN_PASSWORD COOKIE_SECURE ALLOW_GUEST ALLOW_PUBLIC_PRACTICE BIND_IP VOLUME_NAME

setting() {
    awk -v key="$1" '
        /^[[:space:]]*#/ { next }
        {
            sub(/^[[:space:]]*(export[[:space:]]+)?/, "")
            if ($0 !~ "^" key "[[:space:]]*=") next
            sub(/^[^=]*=[[:space:]]*/, "")
            sub(/[[:space:]]+#.*/, "")
            sub(/[[:space:]]+$/, "")
            gsub(/^[\047"]|[\047"]$/, "")
            value=$0; found=1
        }
        END { if (!found) exit 1; print value }
    ' .env
}

action=create
if [ -f .env ]; then
    [ -r .env ] || fail '无法读取已有 .env，请检查权限'
    echo '保留已有 .env；忽略传入的端口与来源，不重置密码。'
    port=$(setting PORT) || port=8010
    port=${port:-8010}
    if current_target=$(setting BUILD_TARGET); then
        [ "$current_target" = "$target" ] || fail "已有 BUILD_TARGET 不是 $target，拒绝切换现有部署。请按迁移文档操作。"
        action=keep
    else
        action=append
        echo "仅追加缺失的 BUILD_TARGET=$target。"
    fi
    origins=$(setting WEB_ALLOWED_ORIGINS) || origins=
    frontend_origin=$(setting WEB_FRONTEND_ORIGIN) || frontend_origin=
elif [ -n "$origins" ]; then
    printf '%s\n' "$origins" | awk -F, '
        NR != 1 { exit 1 }
        {
            for (idx=1; idx<=NF; idx++) {
                if ($idx !~ /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/) exit 1
                if (split($idx, parts, ":") == 3 && (parts[3]+0 < 1 || parts[3]+0 > 65535)) exit 1
            }
        }
    ' || fail 'WEB_ALLOWED_ORIGINS 需为精确小写 HTTPS 来源，多个用逗号分隔，不含路径或尾斜线'
fi
case $port in ''|0*|*[!0-9]*) fail 'PORT 应为 1–65535' ;; esac
[ "$port" -le 65535 ] || fail 'PORT 应为 1–65535'
health="http://127.0.0.1:$port/api/health"

env_content() {
    secure=1
    if [ "$mode" = integrated ]; then secure=0; fi
    printf '%s\n' "BUILD_TARGET=$target" BIND_IP=127.0.0.1 "PORT=$port" "VOLUME_NAME=$volume_name" \
        ADMIN_USER=admin "ADMIN_PASSWORD=$1" "COOKIE_SECURE=$secure" ALLOW_GUEST=0 ALLOW_PUBLIC_PRACTICE=0 \
        "WEB_ALLOWED_ORIGINS=$origins" "WEB_FRONTEND_ORIGIN=$frontend_origin"
}

if [ "$mode" = integrated ] && [ -n "$origins" ]; then
    fail '一体化模式不需要跨域来源；请使用 --mode backend 部署 EdgeOne API'
fi

if [ -n "$frontend_origin" ]; then
    printf '%s\n' "$frontend_origin" | awk '
        NR != 1 || $0 !~ /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/ { exit 1 }
    ' || fail '前端来源需为精确小写 HTTPS 根地址，不含路径或尾斜线'
    [ "$origins" = "$frontend_origin" ] || fail 'WEB_FRONTEND_ORIGIN 必须与唯一的 WEB_ALLOWED_ORIGINS 相同'
fi

if [ "$dry_run" = 1 ]; then
    echo "[dry-run] 部署模式：$mode"
    echo '[dry-run] 检查 Docker Engine、Docker Compose v2 和 curl'
    if [ "$action" != keep ]; then echo '[dry-run] 检查当前项目是否已有 dppffe 容器'; fi
    if [ "$action" = create ]; then
        if [ "$mode" = integrated ]; then echo '[dry-run] 检查 dppffe-study 卷是否已存在'; else echo '[dry-run] 检查 dpfe-backend-study 卷是否已存在'; fi
        echo '[dry-run] 新建 .env (600)：'
        env_content '********'
    fi
    echo '[dry-run] docker compose up -d --build --wait'
    echo "[dry-run] curl -fsS $health"
    exit 0
fi

command -v docker >/dev/null 2>&1 || fail '请先安装 Docker Engine 和 Docker Compose v2 插件'
docker compose version >/dev/null 2>&1 || fail '请安装支持 --wait 的 Docker Compose v2 插件'
docker info >/dev/null 2>&1 || fail '请启动 Docker Engine 并确认当前用户有访问权限'
command -v curl >/dev/null 2>&1 || fail '请先安装 curl'

if [ "$action" != keep ]; then
    containers=$(docker compose ps -a -q dppffe) || fail '无法检查当前 Compose 项目'
    [ -z "$containers" ] || fail '本项目已有容器，拒绝替换；请检查原配置并按迁移文档操作'
fi
if [ "$action" = create ]; then
    volumes=$(docker volume ls -q) || fail '无法检查数据卷'
    if printf '%s\n' "$volumes" | grep -qx "$volume_name"; then
        fail "$volume_name 卷已存在，请恢复原 .env 或手动选择独立卷"
    fi
    password=$(od -An -v -N24 -tx1 /dev/urandom | tr -d ' \n')
    [ "${#password}" = 48 ] || fail '无法生成安全密码'
    (umask 077; set -C; env_content "$password" > .env) || fail '无法安全创建 .env'
elif [ "$action" = append ]; then
    printf '\nBUILD_TARGET=%s\n' "$target" >> .env || fail '无法追加 BUILD_TARGET'
fi

docker compose up -d --build --wait || fail 'Compose 启动失败；保留 .env，重试不会重置密码'
result=$(curl --noproxy '*' --max-time 10 -fsS "$health") || fail '本机健康检查失败'
printf '%s\n' "$result" | grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' || fail '健康检查未返回 ok=true'
if [ "$action" = create ]; then
    printf '管理员 admin 初始密码（仅显示一次）：%s\n' "$password"
    echo '请安全保存，首次登录后从 .env 移除 ADMIN_PASSWORD 并执行 docker compose up -d --wait。'
fi
echo "部署模式：$mode"
if [ "$mode" = integrated ]; then
    printf '一体化站点已就绪：%s\n' "$health"
    echo '网页、API 和数据库均由同一个 Compose 服务提供；无需额外部署 EdgeOne 前端。'
else
    printf '后端已就绪：%s\n' "$health"
    echo "请按 docs/deployment.md 将 HTTPS API 域名反代至 127.0.0.1:$port。"
    if [ -n "$frontend_origin" ]; then
        echo "EdgeOne 前端变量：WEB_FRONTEND_ORIGIN=$frontend_origin"
    else
        echo 'EdgeOne 前端变量：部署前端时设置 WEB_FRONTEND_ORIGIN=https://web.example.org，并把同值写入后端 WEB_ALLOWED_ORIGINS。'
    fi
    echo 'EdgeOne 构建变量：VITE_API_BASE_URL=https://api.example.org（替换为实际 API 域名）。'
    echo '完整前端接入、DNS、验证和回滚步骤：docs/edgeone.md'
fi
