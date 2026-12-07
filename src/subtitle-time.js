export const isAss = extension => extension === 'ass' || extension === 'ssa';

export function milliseconds(value, extension) {
    let match;
    if (isAss(extension)) match = value.match(/^(\d+):([0-5]\d):([0-5]\d)\.(\d{2})$/);
    else if (extension === 'vtt') match = value.match(/^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/);
    else match = value.match(/^(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})$/);
    if (!match) return NaN;
    const time = ((Number(match[1] || 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 +
        Number(match[4]) * (isAss(extension) ? 10 : 1);
    return Number.isSafeInteger(time) ? time : NaN;
}

export function timecode(time, extension, example) {
    const hour = String(Math.floor(time / 3600000));
    const part = (number, width = 2) => String(number).padStart(width, '0');
    const timeOfHour = part(Math.floor(time / 60000) % 60) + ':' + part(Math.floor(time / 1000) % 60);
    if (isAss(extension)) return hour + ':' + timeOfHour + '.' + part((time % 1000) / 10);
    const hours = extension === 'vtt' && hour === '0' && example.split(':').length === 2 ? '' : part(hour) + ':';
    return hours + timeOfHour + (extension === 'srt' && example.includes(',') ? ',' : '.') + part(time % 1000, 3);
}
