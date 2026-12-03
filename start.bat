@echo off
chcp 65001 >nul
title 五子棋 · 联机对战（MySQL 模式）
cd /d "%~dp0"

set "PORT=8080"

echo ============================================================
echo   五子棋 · 联机对战   启动中…
echo ============================================================
echo.

rem ---------- 1. 找 PHP ----------
set "PHP_EXE="
if exist "..\php\php.exe" set "PHP_EXE=..\php\php.exe"
if not defined PHP_EXE if exist "D:\php\php.exe" set "PHP_EXE=D:\php\php.exe"
if not defined PHP_EXE if exist "C:\php\php.exe" set "PHP_EXE=C:\php\php.exe"
if not defined PHP_EXE for %%I in (php.exe) do if not "%%~$PATH:I"=="" set "PHP_EXE=php"

if not defined PHP_EXE (
  echo [x] 没找到 php.exe
  echo     请把 PHP 解压到本项目上一级目录（..\php\php.exe），
  echo     或把 php.exe 所在目录加进系统 PATH。
  echo.
  pause
  exit /b 1
)
echo [1/4] PHP        : %PHP_EXE%

rem ---------- 2. 扩展目录 ----------
rem Windows 版 PHP 在「中文路径」下无法加载任何扩展。
rem 这里把扩展目录指到一个纯英文目录（D:\lwphp-ext）。
if exist "D:\lwphp-ext\php.ini" (
  set "PHPRC=D:\lwphp-ext"
  echo [2/4] PHPRC      : D:\lwphp-ext
) else (
  echo [2/4] PHPRC      : 未设置（用 PHP 自带 php.ini）
)

rem ---------- 3. 扩展体检 ----------
"%PHP_EXE%" -r "exit(extension_loaded('pdo_mysql')?0:1);" >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] pdo_mysql 扩展没有加载 —— 这样连不上 MySQL。
  echo     解决办法任选其一：
  echo       1. 把 PHP 目录挪到纯英文路径（推荐，一劳永逸）
  echo       2. 参照 D:\lwphp-ext 的做法，把扩展 DLL 放到英文目录并配独立 php.ini
  echo       3. 先双击 start-sqlite.bat 用 SQLite 跑起来，功能完全一样
  echo.
  pause
  exit /b 1
)
echo [3/4] pdo_mysql  : 已加载

rem ---------- 4. 起服务 ----------
echo [4/4] 服务地址   : http://127.0.0.1:%PORT%/
echo.
echo   安装向导 : http://127.0.0.1:%PORT%/install.php
echo   数据库   : 读取 config.php（当前为 MySQL）
echo   停止服务 : 按 Ctrl+C
echo.
echo ============================================================
start "" "http://127.0.0.1:%PORT%/"
"%PHP_EXE%" -S 127.0.0.1:%PORT% -t .

pause
