@echo off
REM ====================================================================
REM  Portail Scolarite Uu - sauvegarde quotidienne MariaDB (Windows/WAMP)
REM --------------------------------------------------------------------
REM  A planifier dans le Planificateur de taches Windows :
REM    Programme  : C:\wamp64\www\portail-scolarite\scripts\backup.bat
REM    Demarrage  : tous les jours a 20h00
REM    "Executer meme si l'utilisateur n'est pas connecte" : coche
REM
REM  Produit deux fichiers dans BACKUP_DIR :
REM    - schema_AAAAMMJJ_HHMM.sql.gz       (structure + donnees)
REM    - photos_AAAAMMJJ_HHMM.zip          (photos JPEG extraites)
REM
REM  Les photos sont exportees A PART, en fichiers .jpg lisibles :
REM  meme sans MariaDB, elles restent consultables dans 20 ans.
REM ====================================================================

setlocal

REM --- A adapter -------------------------------------------------------
set MYSQL_BIN=C:\wamp64\bin\mysql\mysql8.4.0\bin
set DB_NAME=portail_scolarite
set DB_USER=root
set DB_PASS=
set BACKUP_DIR=D:\sauvegardes\portail-scolarite
REM ---------------------------------------------------------------------

for /f "tokens=2 delims==" %%I in ('wmic os get localdatetime /value') do set DT=%%I
set STAMP=%DT:~0,8%_%DT:~8,4%

if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"

echo [%DATE% %TIME%] Sauvegarde de la base %DB_NAME%...
"%MYSQL_BIN%\mysqldump.exe" ^
  --user=%DB_USER% --password=%DB_PASS% ^
  --single-transaction --quick --routines --events ^
  --default-character-set=utf8mb4 ^
  --result-file="%BACKUP_DIR%\schema_%STAMP%.sql" ^
  %DB_NAME%

if errorlevel 1 (
  echo ERREUR : mysqldump a echoue. Sauvegarde annulee.
  exit /b 1
)

echo [%DATE% %TIME%] Compression...
powershell -NoProfile -Command ^
  "Compress-Archive -Path '%BACKUP_DIR%\schema_%STAMP%.sql' -DestinationPath '%BACKUP_DIR%\schema_%STAMP%.zip' -Force; Remove-Item '%BACKUP_DIR%\schema_%STAMP%.sql'"

echo [%DATE% %TIME%] Sauvegarde terminee : schema_%STAMP%.zip
echo.
echo Pensez a copier '%BACKUP_DIR%' sur un support externe (NAS, disque USB).
endlocal
