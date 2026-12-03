@echo off
chcp 65001 >nul
title 五子棋 · 联机对战（SQLite 模式 · 免数据库）
cd /d "%~dp0"

set "PORT=8080"

echo ============================================================
echo   五子棋 · 联机对战   启动中（SQLite 模式）
echo   无需 MySQL，数据存到 data\gomoku.sqlite
echo ============================================================
echo.

rem ---------- 1. 找 PHP ----------
set "PHP_EXE="
if exist "..\php\php.exe" set "PHP_EXE=..\php\php.exe"
if not defined PHP_EXE if exist "D:\php\php.exe" set "PHP_EXE=D:\php\php.exe"
if not defined PHP_EXE if exist "C:\php\php.exe" set "PHP_EXE=C:\php\php.exe"
if not defined PHP_EXE for %%I in (php.exe) do if not "%%~$PATH:I"=="" set "PHP_EXE=php"

if not defined PHP_EXE (
  echo [x] 没找到 php.exe，请把 PHP 解压到 ..\php\php.exe
  echo.
  pause
  exit /b 1
)
echo [1/3] PHP        : %PHP_EXE%

rem ---------- 2. 扩展目录 ----------
if exist "D:\lwphp-ext\php.ini" (
  set "PHPRC=D:\lwphp-ext"
  echo [2/3] PHPRC      : D:\lwphp-ext
) else (
  echo [2/3] PHPRC      : 未设置（用 PHP 自带 php.ini）
)

"%PHP_EXE%" -r "exit(extension_loaded('pdo_sqlite')?0:1);" >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] pdo_sqlite 扩展没有加载，SQLite 模式也用不了。
  echo     请把 PHP 目录挪到纯英文路径，或参照 D:\lwphp-ext 配一个独立 php.ini。
  echo.
  pause
  exit /b 1
)

rem ---------- 3. 起服务 ----------
set "GMK_DB_DRIVER=sqlite"

echo [3/3] 服务地址   : http://127.0.0.1:%PORT%/
echo.
echo   安装向导 : http://127.0.0.1:%PORT%/install.php
echo   停止服务 : 按 Ctrl+C
echo.
echo ============================================================
start "" "http://127.0.0.1:%PORT%/install.php"
"%PHP_EXE%" -S 127.0.0.1:%PORT% -t .

pause
