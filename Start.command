#!/bin/sh
# Keep the editor in the foreground so closing this window stops it.
set -u
cd -P "$(dirname "$0")" || exit 1

stop_with_message() {
    printf '%s\n' "$1" >&2
    if [ -t 0 ]; then
        printf '%s' '按回车关闭窗口。'
        read -r answer
    fi
    exit 1
}

if [ -f app/server.py ]; then
    script=app/server.py
    python=./runtime/bin/python3
    [ -x "$python" ] || stop_with_message '找不到随包提供的 Python。请完整解压下载包后重新打开。'
elif [ -f server.py ]; then
    script=server.py
    python=python3
    "$python" -c 'import sqlite3, sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null ||
        stop_with_message '源码版需要 Python 3.9 或更高版本。也可以在项目的 GitHub 首页下载包含 Python 的便携版。'
else
    stop_with_message '找不到编辑器文件。请完整解压下载包，再打开启动文件。'
fi

"$python" -B "$script" --port 8776 --open "$@" && exit 0
stop_with_message '编辑器未能启动，请查看上面的提示。'
