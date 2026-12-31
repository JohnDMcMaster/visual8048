#!/bin/bash
# deploy.sh DEST : copies only the files the page needs. DEST is a folder or user@host:/folder. Deletes nothing there.
[ $# = 1 ] || { echo "usage: $0 /var/www/html/visual8048   or   user@host:/path/visual8048"; exit 1; }
cd "$(dirname "$0")" && exec rsync -rtR --chmod=D755,F644 .htaccess index.html style.css js/{app,chip,cpu,game,view,worker}.js engine/engine.wasm data/{meta,rom}.json data/{net,layout,dev,nodebox,rom}.bin data/{die,plot}.jpg "$1/"
