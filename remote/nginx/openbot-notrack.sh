#!/bin/sh
set -eu

action="${1:-start}"

ipt() {
  iptables -w 5 "$@"
}

apply_notrack() {
  if [ "$action" = "stop" ]; then
    ipt -t raw -D "$@" -j CT --notrack 2>/dev/null || true
    ipt -t raw -D "$@" -j NOTRACK 2>/dev/null || true
  else
    ipt -t raw -C "$@" -j CT --notrack 2>/dev/null \
      || ipt -t raw -C "$@" -j NOTRACK 2>/dev/null \
      || ipt -t raw -I "$@" -j CT --notrack
  fi
}

apply_filter_top() {
  chain="$1"
  shift
  if [ "$action" = "stop" ]; then
    ipt -D "$chain" "$@" 2>/dev/null || true
  else
    ipt -C "$chain" "$@" 2>/dev/null || ipt -I "$chain" 1 "$@"
  fi
}

if [ "$action" = "stop" ] || ! ipt -t nat -S 2>/dev/null | grep -qE '(127\.|(-i|-o) lo\b).*-j (DNAT|REDIRECT|MASQUERADE)'; then
  apply_notrack PREROUTING -i lo
  apply_notrack OUTPUT -o lo
fi

IF="$(ip -4 route show default | awk '{for (i=1; i<NF; i++) if ($i == "dev") {print $(i+1); exit}}')"
PUBIP=""
if [ -n "$IF" ]; then
  PUBIP="$(ip -4 -o addr show dev "$IF" scope global | awk '{print $4}' | cut -d/ -f1 | head -n 1)"
fi

if [ -n "$IF" ] && [ -n "$PUBIP" ]; then
  add_port_notrack() {
    proto="$1"
    port="$2"
    if [ "$action" = "stop" ]; then
      apply_notrack PREROUTING -i "$IF" -d "$PUBIP" -p "$proto" --dport "$port"
      apply_notrack OUTPUT -o "$IF" -s "$PUBIP" -p "$proto" --sport "$port"
      return
    fi
    if ipt -t nat -S 2>/dev/null | grep -qE -- "-p ${proto}.*--dport ${port} .*-j (DNAT|REDIRECT)"; then
      return
    fi
    if ipt -S ufw-user-input 2>/dev/null | grep -qE -- "^-A ufw-user-input (-i ${IF} )?-p ${proto} -m ${proto} --dport ${port} -j ACCEPT$"; then
      apply_notrack PREROUTING -i "$IF" -d "$PUBIP" -p "$proto" --dport "$port"
      apply_notrack OUTPUT -o "$IF" -s "$PUBIP" -p "$proto" --sport "$port"
    fi
  }
  add_port_notrack tcp 443
  add_port_notrack tcp 5349
  add_port_notrack tcp 3478
  add_port_notrack udp 3478
fi

if [ "$action" = "stop" ]; then
  apply_filter_top INPUT -m conntrack --ctstate UNTRACKED -j ACCEPT
  apply_filter_top OUTPUT -m conntrack --ctstate UNTRACKED -j ACCEPT
  exit 0
fi

if ipt -S ufw-user-input >/dev/null 2>&1 \
  && ! ipt -S ufw-user-input | grep -qE ' -j (DROP|REJECT|ufw-user-limit)' \
  && ! ipt -S INPUT | grep -qE '^-A INPUT (.* )?-j (DROP|REJECT|f2b-|fail2ban)'; then
  apply_filter_top INPUT -m conntrack --ctstate UNTRACKED -j ACCEPT
fi

if ipt -S ufw-user-output >/dev/null 2>&1 \
  && ! ipt -S ufw-user-output | grep -qE ' -j (DROP|REJECT|ufw-user-limit)' \
  && ! ipt -S OUTPUT | grep -qE '^-A OUTPUT (.* )?-j (DROP|REJECT)'; then
  apply_filter_top OUTPUT -m conntrack --ctstate UNTRACKED -j ACCEPT
fi
