<#import "template.ftl" as layout>
<#assign invitedTo = (user.attributes.invitedTo)!"" invitedBy = (user.attributes.invitedBy)!"">
<@layout.emailLayout>
<#if invitedTo?has_content>
  <h1 style="margin:0 0 14px;font:600 22px/1.25 'Barlow',Arial,sans-serif;">${msg("inviteTitle", invitedTo)}</h1>
  <p style="margin:0 0 10px;">${msg("inviteBody", (invitedBy?has_content)?then(invitedBy, msg("someone")), invitedTo)}</p>
  <p style="margin:0;">${msg("inviteSteps")}</p>
  <@layout.button href=link label=msg("inviteButton")/>
<#else>
  <h1 style="margin:0 0 14px;font:600 22px/1.25 'Barlow',Arial,sans-serif;">${msg("actionsTitle")}</h1>
  <p style="margin:0;">${msg("actionsBody")}</p>
  <@layout.button href=link label=msg("actionsButton")/>
</#if>
<p style="margin:18px 0 0;font-size:13px;color:#5f6367;">${msg("linkLasts", linkExpirationFormatter(linkExpiration))}</p>
</@layout.emailLayout>
