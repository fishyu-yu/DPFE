proxy_pass http://127.0.0.1:8010;
# Force a known Content-Length even on chunked uploads.
proxy_http_version 1.0;
proxy_request_buffering on;
proxy_set_header Host $public_host;
proxy_set_header X-Forwarded-Proto https;
proxy_set_header X-Forwarded-Host "";
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header Forwarded "";
proxy_set_header X-Origin-Secret "";
proxy_set_header Accept-Encoding "";
proxy_connect_timeout 10s;
proxy_send_timeout 120s;
proxy_read_timeout 120s;
proxy_buffering off;
proxy_cache off;
proxy_hide_header Cache-Control;
add_header Cache-Control no-store always;
gzip off;
