@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
if exist "app\server.py" goto portable
if not exist "server.py" goto incomplete

py -3 -c "import sqlite3, sys; sys.exit(sys.version_info < (3, 9))" >nul 2>&1
if not errorlevel 1 goto py_launcher
python -c "import sqlite3, sys; sys.exit(sys.version_info < (3, 9))" >nul 2>&1
if errorlevel 1 goto missing_python
python -X utf8 -B server.py --port 8776 --open %*
goto finished

:py_launcher
py -3 -X utf8 -B server.py --port 8776 --open %*
goto finished

:portable
if not exist "runtime\python.exe" goto incomplete
"runtime\python.exe" -X utf8 -B "app\server.py" --port 8776 --open %*
goto finished

:missing_python
echo 源码版需要 Python 3.9 或更高版本。也可以在项目的 GitHub 首页下载包含 Python 的便携版。
goto failed

:incomplete
echo 找不到编辑器文件。请右键点击下载的 ZIP，选择「全部解压缩」，再双击 Start.cmd。
goto failed

:finished
if not errorlevel 1 goto success
echo 编辑器未能启动，请查看上面的提示。
:failed
pause
popd
exit /b 1

:success
popd
exit /b 0
