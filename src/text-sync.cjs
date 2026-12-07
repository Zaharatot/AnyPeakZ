function difference(before, after) {
    let from = 0;
    while (from < before.length && from < after.length && before[from] === after[from]) from += 1;
    let beforeEnd = before.length;
    let afterEnd = after.length;
    while (beforeEnd > from && afterEnd > from && before[beforeEnd - 1] === after[afterEnd - 1]) {
        beforeEnd -= 1;
        afterEnd -= 1;
    }
    return { from, to: beforeEnd, insert: after.slice(from, afterEnd) };
}

function mergeText(base, local, remote) {
    if (local === remote || base === remote) return local;
    if (base === local) return remote;
    const change = difference(base, local);
    const other = difference(base, remote);
    const sameStart = change.from === other.from;
    const localFirst = !sameStart && change.to <= other.from;
    const remoteFirst = !sameStart && other.to <= change.from;
    if (!localFirst && !remoteFirst) return null;
    const shift = remoteFirst ? other.insert.length - (other.to - other.from) : 0;
    return remote.slice(0, change.from + shift) + change.insert + remote.slice(change.to + shift);
}

module.exports = { difference, mergeText };
