# Include inside an API-only server. Set $public_host to a constant there.
client_body_timeout 120s;
access_log off;
error_log /var/log/nginx/dpfe-error.log crit;
# Reject oversized chunks before forwarding, so an early upstream 413
# cannot become a broken pipe while nginx is still flushing the body.
location = /api/admin/backup/restore {
    client_max_body_size 52m;
    include /etc/nginx/dpfe-forward.inc;
}
location ~ ^/api/(course|admin/bank|paper)/ {
    client_max_body_size 64000000;
    include /etc/nginx/dpfe-forward.inc;
}
location ~ ^/api(?:/|$) {
    client_max_body_size 9000000;
    include /etc/nginx/dpfe-forward.inc;
}
location / { return 404; }
