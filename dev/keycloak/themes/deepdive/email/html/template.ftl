<#macro emailLayout>
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#EBEBEE;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EBEBEE;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #CFCFD6;border-radius:4px;">
        <tr><td style="background:#1C1D26;padding:18px 28px;border-radius:4px 4px 0 0;">
          <span style="font:600 22px/1 'Barlow',Arial,sans-serif;color:#E8E8EC;letter-spacing:.01em;">deepdive</span>
          <span style="display:inline-block;width:28px;height:3px;background:#8C5FF6;margin-left:10px;vertical-align:middle;"></span>
        </td></tr>
        <tr><td style="padding:28px;font:400 15px/1.55 'Barlow',Arial,sans-serif;color:#18181D;">
          <#nested>
        </td></tr>
        <tr><td style="padding:14px 28px 22px;font:400 12px/1.5 'Barlow',Arial,sans-serif;color:#55555F;border-top:1px solid #EBEBEE;">
          ${msg("emailFooter")}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
</#macro>

<#macro button href label>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0;"><tr><td style="background:#4F20F9;border-radius:3px;">
  <a href="${href}" style="display:inline-block;padding:12px 22px;font:600 15px/1 'Barlow',Arial,sans-serif;color:#FFFFFF;text-decoration:none;">${label}</a>
</td></tr></table>
<p style="margin:0;font-size:12px;color:#55555F;">${msg("buttonFallback")} <a href="${href}" style="color:#4F20F9;word-break:break-all;">${href}</a></p>
</#macro>
