+++
title = "🥽🔦"
+++
<link href="../pagefind/pagefind-ui.css" rel="stylesheet">
<script src="../pagefind/pagefind-ui.js"></script>

<div id="search"></div>
<script>
  window.addEventListener('load', (event) => {
      new PagefindUI({ element: "#search", showSubResults: true, pageSize: 100 });
  });
</script>