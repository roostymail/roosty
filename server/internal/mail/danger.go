package mail

import (
	"mime"
	"path"
	"strings"
)

// File types that run code or open active content when the user double-clicks
// them after downloading. The list follows what mail providers block or warn
// about: programs, scripts, installers, shortcuts, web pages, disk images and
// office documents with macros. Plain XML and source code in languages that
// need an interpreter are left out on purpose: they are everyday attachments
// (electronic invoices, for one) and a warning on each would teach people to
// ignore it. The server still never lets a browser render them.
var dangerousExt = map[string]bool{}

func init() {
	for _, e := range strings.Fields(`
		exe com scr pif cpl dll sys msi msp mst msix appx application appref-ms gadget
		bat cmd ps1 psm1 psd1 vbs vbe js jse wsf wsh ws hta jar jnlp
		sh bash zsh csh ksh command run
		app dmg pkg mpkg scpt workflow action
		apk ipa deb rpm
		lnk url scf inf reg msc website webloc desktop
		html htm xhtml xht shtml mht mhtml svg svgz
		iso img vhd vhdx
		docm dotm xlsm xltm xlam xll pptm potm ppam ppsm sldm
		chm hlp one onepkg
	`) {
		dangerousExt[e] = true
	}
}

// Content types that mean "program" or "active web content" whatever the name.
var dangerousTypes = []string{
	"text/html", "application/xhtml+xml", "image/svg+xml",
	"javascript", "ecmascript", "x-msdownload", "x-msdos-program", "x-ms-installer", "x-msi",
	"x-sh", "x-shellscript", "x-bat", "x-executable", "x-dosexec", "x-mach-binary",
	"java-archive", "vnd.android.package-archive", "x-apple-diskimage", "x-iso9660-image",
	"application/hta", "x-ms-shortcut", "vnd.ms-htmlhelp", "macroenabled",
}

// DangerousAttachment reports whether an attachment should carry a warning
// before download and must never be shown inside the browser. The name is the
// cleaned one (see CleanFilename); only its last extension counts, because that
// is what the operating system uses to decide how to open the file.
func DangerousAttachment(name, contentType string) bool {
	ext := strings.ToLower(strings.TrimPrefix(path.Ext(strings.TrimRight(name, ". ")), "."))
	if dangerousExt[ext] {
		return true
	}
	ct := strings.ToLower(strings.TrimSpace(contentType))
	if base, _, err := mime.ParseMediaType(ct); err == nil {
		ct = base
	}
	for _, t := range dangerousTypes {
		if strings.Contains(ct, t) {
			return true
		}
	}
	return false
}
