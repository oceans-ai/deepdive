<#import "template.ftl" as layout>
<@layout.emailLayout>
  <h1 style="margin:0 0 14px;font:600 22px/1.25 'Barlow',Arial,sans-serif;">${msg("verifyTitle")}</h1>
  <p style="margin:0;">${msg("verifyBody")}</p>
  <@layout.button href=link label=msg("verifyButton")/>
  <p style="margin:18px 0 0;font-size:13px;color:#5f6367;">${msg("linkLasts", linkExpirationFormatter(linkExpiration))}</p>
</@layout.emailLayout>
