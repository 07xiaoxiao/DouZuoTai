import { productName } from './src/lib/product-brand';

export function verificationEmail(code: string, action: string, email: string, minutes: number) {
  const subject = `${productName} · ${action}验证码`;
  const description = `请输入以下验证码，完成${productName}账号的${action}验证。`;
  const expiration = `验证码在 ${minutes} 分钟内有效，请勿转发或透露给他人。`;
  const ignored = '如果你没有发起此操作，可以忽略这封邮件。';
  const recipient = email.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

  return {
    subject,
    headers: { 'Content-Language': 'zh-CN' },
    text: `${subject}\n\n${description}\n\n${code}\n\n${expiration}\n${ignored}`,
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#fff;color:#1c2b33;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff">
    <tr><td align="center" style="padding:48px 20px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px">
        <tr><td align="center" style="padding:0 0 36px">
          <table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td width="28" height="28" align="center" bgcolor="#171717" style="background:#171717;color:#fff;font-size:17px;line-height:28px;font-weight:bold">抖</td>
              <td style="padding-left:8px;color:#171717;font-size:19px;font-weight:bold">${productName}</td>
            </tr>
          </table>
        </td></tr>
        <tr><td style="padding:0 0 16px;font-size:16px;line-height:25px">${description}</td></tr>
        <tr><td style="padding:0 0 6px;color:#465a69;font-size:13px;line-height:20px">验证码</td></tr>
        <tr><td align="center" bgcolor="#eff2f5" style="padding:18px 8px;background:#eff2f5;color:#1c2b33;font-family:Consolas,monospace;font-size:30px;line-height:40px;letter-spacing:6px;font-weight:bold">${code}</td></tr>
        <tr><td style="padding:16px 0 4px;font-size:14px;line-height:22px">${expiration}</td></tr>
        <tr><td style="padding:0 0 28px;color:#465a69;font-size:14px;line-height:22px">${ignored}</td></tr>
        <tr><td align="center" style="padding:16px 0 0;border-top:1px solid #dadde1;color:#465a69;font-size:12px;line-height:20px">
          此邮件已发送至 <strong style="color:#185abc;overflow-wrap:anywhere">${recipient}</strong><br>© ${productName}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}
