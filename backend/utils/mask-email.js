// Masks an email address for log output so the full address never ends up in
// the application log: "alice@example.com" becomes "a***@example.com".
const maskEmail = (email) => {
    if (typeof email !== 'string') return '***';
    const at = email.lastIndexOf('@');
    if (at <= 0) return '***';
    return `${email[0]}***${email.slice(at)}`;
};

module.exports = { maskEmail };
